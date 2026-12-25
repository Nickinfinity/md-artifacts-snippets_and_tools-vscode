import { ElementStub, makePageDom, makeWebviewDom, type WebviewDom } from './webview-dom-harness.js';

/** A message the extension posts to a page, with what the user did before it came. */
export interface Incoming {
    readonly message: Readonly<Record<string, unknown>>;
    /** Clicks, typed code or earlier messages that give the message something to change. */
    readonly before?: ReadonlyArray<(dom: WebviewDom) => void>;
}

/** One page to record. Value Object. */
export interface RecordedPage {
    readonly name: string;
    readonly html: string;
    readonly state?: { mode?: unknown; query?: unknown };
    readonly incoming?: readonly Incoming[];
}

interface Running {
    readonly dom: WebviewDom;
    /** Runs every pending timer, shortest first; no test waits. */
    flush(): void;
    /** Focus and select calls so far. */
    readonly focus: string[];
}

interface Gesture {
    readonly name: string;
    readonly events: ReadonlyArray<readonly [type: string, init: Record<string, unknown>]>;
}

type Path = readonly number[];

const FIELDS = new Set(['input', 'textarea', 'select']);
const CONTROLS = new Set([...FIELDS, 'button']);
const POINTER = ['pointerdown', 'pointermove', 'pointerup'];
/** What the harness cannot show: these script lines are stored as text instead. */
const UNSEEN = /PointerCapture|\.select\(\)/;

/**
 * Drives every control of a page and every message its script handles, each on a fresh page,
 * and writes down what is posted and what changes. Controls are read from the page itself
 * (form elements and anything with a listener), so a new one shows up as a difference. A control
 * that appears or changes after a click or a message is driven after it, one step deep.
 *
 * Pattern: Memento (originator)
 *
 * @example
 * new Golden('interactions').assert('main-pane.txt', new InteractionRecorder(page).record());
 */
export class InteractionRecorder {
    private readonly script: string;
    private readonly seen = new Set<string>();
    private readonly later: string[] = [];

    /**
     * @param page - The page and the messages to send it.
     *
     * @example
     * new InteractionRecorder({ name: 'idle', html });
     */
    constructor(private readonly page: RecordedPage) {
        this.script = Array.from(page.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), m => m[1]).join('\n');
    }

    /**
     * The commands the page's script compares `command` with.
     *
     * @returns The names, sorted.
     *
     * @example
     * recorder.handledCommands(); // → ['saveFailed']
     */
    handledCommands(): string[] {
        const found = this.script.matchAll(/(?:\.command\s*===?\s*|\bcase\s+)['"](\w+)['"]/g);
        return [...new Set(Array.from(found, m => m[1]))].sort();
    }

    /**
     * Records the page.
     *
     * @returns The load, every control, every message and the unseen script lines, as text.
     *
     * @example
     * const text = new InteractionRecorder(page).record();
     */
    record(): string {
        const proto = ElementStub.prototype;
        const focus = proto.focus;
        const select = Object.getOwnPropertyDescriptor(proto, 'select');
        try {
            this.seen.clear();
            this.later.length = 0;
            const out = [`## ${this.page.name}`, ...this.load(), '### controls', ...this.controls(), '### messages', ...this.messages()];
            const unseen = this.script.split('\n').filter(line => UNSEEN.test(line)).map(line => `  ${line.trim()}`);
            return [...out, '### after a click or a message', ...this.later, '### by script text (harness cannot show it)', ...unseen, ''].join('\n');
        } finally {
            proto.focus = focus;
            if (select) { Object.defineProperty(proto, 'select', select); }
            else { Reflect.deleteProperty(proto, 'select'); }
        }
    }

    private start(): Running {
        const queue = new Map<number, { fn: () => void; ms: number }>();
        let next = 0;
        const focus: string[] = [];
        const spy = (verb: string) => function (this: ElementStub): void {
            focus.push(`${verb} ${InteractionRecorder.label(this)}`);
        };
        ElementStub.prototype.focus = spy('focus');
        Object.assign(ElementStub.prototype, { select: spy('select') });
        const dom = makePageDom(this.page.html, {
            strictIds: true, state: this.page.state, clipboardText: 'pasted',
            timers: {
                setTimeout: (fn, ms) => { queue.set(++next, { fn, ms: ms ?? 0 }); return next; },
                clearTimeout: id => { queue.delete(Number(id)); },
            },
        });
        const flush = (): void => {
            for (let round = 0; queue.size > 0 && round < 50; round++) {
                const [id, timer] = [...queue].sort((a, b) => a[1].ms - b[1].ms || a[0] - b[0])[0];
                queue.delete(id);
                timer.fn();
            }
        };
        return { dom, flush, focus };
    }

    private load(): string[] {
        const markup = this.page.html.slice(Math.max(this.page.html.indexOf('<body'), 0)).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        const raw = this.snapshot(makeWebviewDom({ seedHtml: markup, script: '' }));
        const run = this.start();
        run.flush();
        return ['on load:', ...this.effect(run, raw, 0, 0, 0)];
    }

    private controls(): string[] {
        const run = this.start();
        run.flush();
        return this.elements(run.dom).filter(([el]) => this.isControl(el)).flatMap(([el, path]) => this.drive(el, path, []));
    }

    /** Every gesture of one control, each on a fresh page brought to the same point by `before`. */
    private drive(el: ElementStub, path: Path, before: ReadonlyArray<(run: Running) => void>): string[] {
        const lines = [`[${this.describe(el)}] listens: ${el.listenedTypes().join() || 'nothing'}`];
        for (const gesture of this.gestures(el)) {
            const run = this.prepared(before);
            const target = this.at(run.dom, path);
            this.fill(target, gesture);
            const act = (on: Running): void => {
                const it = this.at(on.dom, path);
                this.fill(it, gesture);
                gesture.events.forEach(([type, init]) => on.dom.fire(it, type, init));
                on.flush();
            };
            const was = this.snapshot(run.dom);
            const known = this.identities(run.dom);
            const [posts, states, focused] = [run.dom.posted.length, run.dom.stateWrites.length, run.focus.length];
            let prevented = false;
            const probes = gesture.events.map(([type]) => {
                const probe = (ev: { defaultPrevented?: boolean }): void => { prevented ||= ev.defaultPrevented === true; };
                run.dom.document.addEventListener(type, probe);
                return [type, probe] as const;
            });
            gesture.events.forEach(([type, init]) => run.dom.fire(target, type, init));
            probes.forEach(([type, probe]) => run.dom.document.removeEventListener(type, probe));
            run.flush();
            lines.push(` ${gesture.name}${prevented ? ' (default prevented)' : ''}:`, ...this.effect(run, was, posts, states, focused));
            if (before.length === 0) { this.follow(run.dom, known, [act], `${this.describe(el)} ${gesture.name}`); }
        }
        return lines;
    }

    private messages(): string[] {
        return (this.page.incoming ?? []).flatMap(({ message, before = [] }) => {
            const steps = before.map(step => (run: Running): void => { step(run.dom); run.flush(); });
            const send = (run: Running): void => { run.dom.dispatch({ ...message }); run.flush(); };
            const run = this.prepared(steps);
            const was = this.snapshot(run.dom);
            const known = this.identities(run.dom);
            const [posts, states, focused] = [run.dom.posted.length, run.dom.stateWrites.length, run.focus.length];
            send(run);
            const name = JSON.stringify(message);
            const lines = [`${name}${before.length > 0 ? ` after ${before.length} step(s)` : ''}:`, ...this.effect(run, was, posts, states, focused)];
            this.follow(run.dom, known, [...steps, send], name);
            return lines;
        });
    }

    /** Drives the controls that are new, or newly shown or enabled, once per kind. */
    private follow(dom: WebviewDom, known: Map<ElementStub, string>, before: ReadonlyArray<(run: Running) => void>, cause: string): void {
        for (const [el, path] of this.elements(dom)) {
            const identity = this.identity(el);
            if (!this.isControl(el) || known.get(el) === identity || this.seen.has(identity)) { continue; }
            this.seen.add(identity);
            this.later.push(`after ${cause}:`, ...this.drive(el, path, before));
        }
    }

    private prepared(before: ReadonlyArray<(run: Running) => void>): Running {
        const run = this.start();
        run.flush();
        before.forEach(step => step(run));
        return run;
    }

    /** Every element with its child-index path; `document` comes first, with the empty path. */
    private elements(dom: WebviewDom): Array<[ElementStub, Path]> {
        const walk = (el: ElementStub, path: Path): Array<[ElementStub, Path]> =>
            [[el, path], ...el.children.flatMap((child, i) => walk(child, [...path, i]))];
        return walk(dom.document, []);
    }

    private at(dom: WebviewDom, path: Path): ElementStub {
        return path.reduce((el, i) => el.children[i], dom.document);
    }

    private isControl(el: ElementStub): boolean {
        return CONTROLS.has(el.tagName) || el.listenedTypes().length > 0;
    }

    private identity(el: ElementStub): string {
        const attrs = Object.entries(el.attrs).filter(([name]) => name !== 'value' && name !== 'data-wired');
        return `${el.tagName} ${JSON.stringify(attrs)} ${el.listenedTypes().join()}`;
    }

    private identities(dom: WebviewDom): Map<ElementStub, string> {
        return new Map(this.elements(dom).map(([el]) => [el, this.identity(el)]));
    }

    private gestures(el: ElementStub): Gesture[] {
        const base = el.tagName === 'button' ? ['click'] : FIELDS.has(el.tagName) ? ['input', 'change'] : [];
        const types = [...new Set([...base, ...el.listenedTypes()])];
        const out = types.flatMap(type => type === 'keydown' ? this.keys() : [this.gesture(type, [type])]);
        if (types.includes('pointerdown')) { out.push(this.gesture('drag', POINTER)); }
        return out;
    }

    private gesture(name: string, types: readonly string[], init: Record<string, unknown> = { clientY: 300, pointerId: 1 }): Gesture {
        return { name, events: types.map(type => [type, init] as const) };
    }

    /** The keys the script names, bare and with Ctrl or Cmd, and one key it does not name. */
    private keys(): Gesture[] {
        const named = [...new Set(Array.from(this.script.matchAll(/\.key\s*[!=]==?\s*'([^']+)'/g), m => m[1]))];
        const key = (name: string, extra: Record<string, unknown>, k: string): Gesture => this.gesture(`keydown ${name}`, ['keydown'], { key: k, ...extra });
        return [
            ...named.flatMap(k => [key(k, {}, k), key(`Ctrl+${k}`, { ctrlKey: true }, k), key(`Meta+${k}`, { metaKey: true }, k)]),
            key('Enter composing', { isComposing: true }, 'Enter'),
            key('a', {}, 'a'),
        ];
    }

    /** Does to a control what the user does before the event: types, moves, ticks, picks. */
    private fill(el: ElementStub, gesture: Gesture): void {
        const type = el.attrs.type;
        if (el.tagName === 'select') { el.value = el.options.at(-1)?.attrs.value ?? 'probe'; }
        else if (type === 'checkbox') { el.checked = !el.checked; }
        else if (FIELDS.has(el.tagName)) { el.value = type !== 'range' ? 'probe' : el.attrs.step === '1' ? '3' : '0.25'; }
        else if ('contenteditable' in el.attrs && gesture.name === 'input') {
            (el.querySelector('.code-content') ?? el).textContent = 'probe VK-new';
        }
    }

    private effect(run: Running, was: string[], posts: number, states: number, focused: number): string[] {
        const posted = run.dom.posted.slice(posts).map(m => `  posts ${JSON.stringify(m)}`);
        const changes = this.diff(was, this.snapshot(run.dom));
        return [
            ...(posted.length > 0 ? posted : ['  silent']),
            ...run.dom.stateWrites.slice(states).map(s => `  keeps state ${JSON.stringify(s)}`),
            ...run.focus.slice(focused).map(f => `  ${f}`),
            ...(changes.length > 0 ? changes : ['  page unchanged']),
        ];
    }

    private static label(el: ElementStub): string {
        const classes = el.className.split(/\s+/).filter(Boolean).map(c => `.${c}`).join('');
        const data = Object.entries(el.attrs).filter(([n]) => n.startsWith('data-') && n !== 'data-wired').map(([n, v]) => `[${n}=${v}]`).join('');
        return `${el.parentElement ? el.tagName : 'document'}${el.id ? `#${el.id}` : ''}${classes}${data}`;
    }

    private describe(el: ElementStub): string {
        const flags = ['type', 'aria-label'].filter(n => n in el.attrs).map(n => ` ${n}="${el.attrs[n]}"`).join('');
        const state = `${el.disabled ? ' disabled' : ''}${el.hidden ? ' hidden' : ''}`;
        const text = el.tagName === 'button' ? ` "${el.textContent.replace(/\s+/g, ' ').trim()}"` : '';
        return `${InteractionRecorder.label(el)}${flags}${state}${text}`;
    }

    /** One line per element: what a user or a script can see of it. `<html>` has one only once a script styles it. */
    private snapshot(dom: WebviewDom): string[] {
        const root = this.styles(dom.documentElement);
        const lines = this.elements(dom).slice(1).map(([el, path]) => {
            const attrs = Object.entries(el.attrs).filter(([n]) => n !== 'data-wired').map(([n, v]) => ` ${n}="${v}"`).join('');
            const value = FIELDS.has(el.tagName) ? ` value=${JSON.stringify(el.value)}${el.checked ? ' checked' : ''}` : '';
            const display = el.style.display ? ` display=${el.style.display}` : '';
            const text = el.ownText.replace(/\s+/g, ' ').trim();
            return `${'·'.repeat(path.length)}<${el.tagName}${attrs}>${value}${display}${this.styles(el)}${text ? ` "${text}"` : ''}`;
        });
        return root ? [`<html>${root}`, ...lines] : lines;
    }

    /** What `style.setProperty` set on an element. */
    private styles(el: ElementStub): string {
        return Object.entries(el.styleProps).map(([name, value]) => ` ${name}: ${value};`).join('');
    }

    /** Lines gone (`-`) and come (`+`), by longest common subsequence. */
    private diff(a: readonly string[], b: readonly string[]): string[] {
        const same = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
        for (let i = a.length - 1; i >= 0; i--) {
            for (let j = b.length - 1; j >= 0; j--) {
                same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
            }
        }
        const out: string[] = [];
        let [i, j] = [0, 0];
        while (i < a.length || j < b.length) {
            if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
            else if (j >= b.length || (i < a.length && same[i + 1][j] >= same[i][j + 1])) { out.push(`  - ${a[i++]}`); }
            else { out.push(`  + ${b[j++]}`); }
        }
        return out;
    }
}
