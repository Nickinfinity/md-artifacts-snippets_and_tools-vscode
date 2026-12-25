import { PREVIEW_CLIENT_JS } from '../src/ui/panels/artifactPicker/preview.clientJs.js';

/**
 * A minimal DOM emulator for running webview client scripts under Node,
 * strict enough to see identity bugs that `webview-script-executes.test.ts`
 * cannot: that suite's stub returns a *fresh* element from every
 * `getElementById`, so it is structurally blind to an innerHTML-replacement
 * defect. This one tracks element identity, `innerHTML` as a real
 * parse/serialize round-trip (ids, `class`, `data-*`, nesting), and event
 * bubbling — the three things a delegated-listener fix needs to be provable.
 *
 * **First non-`.test.ts` file under `test/`.** `tsconfig.json` includes
 * `test/**\/*`, `.vscode-test.mjs` globs `dist/test/**\/*.test.js` (this file
 * is imported, never collected as a suite), and `lint: "eslint src"` skips
 * `test/` entirely.
 *
 * Deliberately small: only the selectors and DOM operations the client scripts
 * actually use are supported — see {@link parseSelector}. Any other selector
 * throws, so a control cannot look silent by mistake. It is not a browser.
 *
 * **Limit:** there are no text nodes. An element's own text comes before its children, so
 * mixed content changes order: do not assert posted code from a highlighted block.
 */

// ── Internal element model ──────────────────────────────────────────────────

/** Void (self-closing, no matching close tag) HTML tags used by the client scripts. */
const VOID_TAGS = new Set(['input', 'br', 'img', 'hr', 'meta']);

/**
 * Converts a `dataset` property name to its `data-*` attribute spelling.
 *
 * @param prop - camelCase dataset property name (e.g. `varSource`).
 * @returns kebab-case suffix (e.g. `var-source`).
 *
 * @example
 * kebabCase('varSource'); // → 'var-source'
 */
function kebabCase(prop: string): string {
    return prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/**
 * One emulated DOM element. Identity is the object itself — `document.getElementById`
 * and `querySelector`/`querySelectorAll` all resolve to the *same* instance until an
 * ancestor's `innerHTML` is reassigned, which drops this subtree and mints new instances.
 */
export class ElementStub {
    children: ElementStub[] = [];
    parentElement: ElementStub | null = null;
    private ownValue: string | undefined;
    /** This element's own direct text runs (not descendants') — set at parse time by
     * `appendText`. `textContent` (below) is the real-DOM-matching recursive getter. */
    ownText = '';
    checked: boolean;
    /**
     * Minimal Node surface so `CODE_BLOCK_CLIENT_JS`'s caret restore can walk this
     * tree without throwing. `placeCaret` recurses `node.childNodes` looking for a
     * `nodeType === 3` text node; this stub models elements only, so it reports
     * ELEMENT_NODE with no children and `walk` falls straight through to the
     * `range.selectNodeContents(el)` branch that `createRange` already stubs.
     *
     * Needed because the harness passes REAL timers, so the debounced
     * `scheduleRender` fires ~150ms after an `input` — typically after the test
     * that fired it has finished, landing any throw as an uncaught exception
     * attributed to whatever suite is running then.
     */
    readonly nodeType = 1;
    readonly length = 0;
    get childNodes(): ElementStub[] { return this.children; }
    /** What `style.setProperty` was given, by property name. */
    readonly styleProps: Record<string, string> = {};
    style: { setProperty: (name: string, val: string) => void; display: string } = {
        setProperty: (name, val) => { this.styleProps[name] = val; },
        display: '',
    };
    dataset: Record<string, string>;
    private readonly eventListeners = new Map<string, Array<(ev: SyntheticEvent) => void>>();

    constructor(
        public readonly tagName: string,
        public readonly attrs: Record<string, string>,
    ) {
        this.ownValue = attrs.value;
        this.checked = 'checked' in attrs;
        // A real DOM reflects a seeded `style="display:none;"` attribute into
        // `.style.display` immediately — this stub didn't (Finding #25), so a
        // restore round-trip reported a hidden button as visible.
        if (attrs.style) {
            const m = /display\s*:\s*([^;]+)/.exec(attrs.style);
            if (m) { this.style.display = m[1].trim(); }
        }
        this.dataset = new Proxy({} as Record<string, string>, {
            get: (_t, prop: string): string => this.attrs[`data-${kebabCase(prop)}`],
            set: (_t, prop: string, val: string): boolean => {
                this.attrs[`data-${kebabCase(prop)}`] = val;
                return true;
            },
        });
    }

    /** Real-DOM-matching: recursive over descendants, own text runs included, matching
     * the property `IDLE_CLIENT_JS` reads off a row whose label lives in a child `span`. */
    get textContent(): string {
        return this.ownText + this.children.map((c) => c.textContent).join('');
    }
    set textContent(v: string) {
        this.detachChildren();
        this.ownText = v;
    }

    /** A `<select>` without a value of its own has that of its selected option, or of the first. */
    get value(): string {
        if (this.ownValue !== undefined || this.tagName !== 'select') { return this.ownValue ?? ''; }
        const option = this.options.find((o) => o.selected) ?? this.options[0];
        return option?.attrs.value ?? option?.textContent ?? '';
    }
    set value(v: string) { this.ownValue = v; }

    get disabled(): boolean { return 'disabled' in this.attrs; }
    set disabled(v: boolean) { this.reflect('disabled', v); }

    get selected(): boolean { return 'selected' in this.attrs; }
    /** Selecting an option takes the selection from its siblings and from a value set by hand. */
    set selected(v: boolean) {
        if (v && this.parentElement) {
            this.parentElement.options.forEach((o) => { delete o.attrs.selected; });
            this.parentElement.ownValue = undefined;
        }
        this.reflect('selected', v);
    }

    get type(): string { return this.attrs.type ?? ''; }
    set type(v: string) { this.attrs.type = v; }

    get firstChild(): ElementStub | null { return this.firstElementChild; }
    get parentNode(): ElementStub | null { return this.parentElement; }
    get nextSibling(): ElementStub | null {
        const siblings = this.parentElement?.children ?? [];
        return siblings[siblings.indexOf(this) + 1] ?? null;
    }

    /** A click by script; like a real one it does nothing on a disabled control. */
    click(): void { if (!this.disabled) { bubble(this, { type: 'click', target: this }); } }

    /** Keeps a boolean attribute in step with its property. */
    private reflect(name: string, on: boolean): void {
        if (on) { this.attrs[name] = ''; } else { delete this.attrs[name]; }
    }

    get id(): string { return this.attrs.id ?? ''; }
    set id(v: string) { this.attrs.id = v; }

    get firstElementChild(): ElementStub | null { return this.children[0] ?? null; }
    get options(): ElementStub[] { return this.children.filter((c) => c.tagName === 'option'); }
    get outerHTML(): string { return serialize([this]); }

    /** Deep clone (attrs, text, value, children); listeners are not carried over. */
    cloneNode(_deep?: boolean): ElementStub {
        const copy = new ElementStub(this.tagName, { ...this.attrs });
        copy.ownValue = this.ownValue;
        copy.checked = this.checked;
        copy.ownText = this.ownText;
        copy.children = this.children.map((c) => { const k = c.cloneNode(true); k.parentElement = copy; return k; });
        return copy;
    }

    get className(): string { return this.attrs.class ?? ''; }
    set className(v: string) { this.attrs.class = v; }

    /** Attribute↔property pair: the markup ships `hidden` as a bare attribute,
     * `IDLE_CLIENT_JS` writes `.hidden` — both directions must agree, or a test
     * reading the attribute after a script write sees stale markup. */
    get hidden(): boolean { return 'hidden' in this.attrs; }
    set hidden(v: boolean) { this.reflect('hidden', v); }

    getAttribute(name: string): string | null { return name in this.attrs ? this.attrs[name] : null; }
    setAttribute(name: string, value: string): void { this.attrs[name] = value; }
    removeAttribute(name: string): void { delete this.attrs[name]; }
    hasAttribute(name: string): boolean { return name in this.attrs; }
    /** Real-DOM-matching: moves `node` (detaching it first) to just before `ref`, or to the end. */
    insertBefore(node: ElementStub, ref: ElementStub | null): ElementStub {
        if (node === ref) { return node; }
        node.remove();
        const at = ref ? this.children.indexOf(ref) : -1;
        if (at === -1) { this.children.push(node); } else { this.children.splice(at, 0, node); }
        node.parentElement = this;
        return node;
    }

    get classList(): { contains(c: string): boolean; add(c: string): void; remove(c: string): void; toggle(c: string, force?: boolean): boolean } {
        const self = this;
        return {
            contains: (c) => (self.attrs.class ?? '').split(/\s+/).includes(c),
            add: (c) => {
                const set = new Set((self.attrs.class ?? '').split(/\s+/).filter(Boolean));
                set.add(c);
                self.attrs.class = [...set].join(' ');
            },
            remove: (c) => {
                self.attrs.class = (self.attrs.class ?? '').split(/\s+/).filter((x) => x !== c).join(' ');
            },
            toggle(c, force) {
                const on = force ?? !this.contains(c);
                if (on) { this.add(c); } else { this.remove(c); }
                return on;
            },
        };
    }

    /** Serializes the live child tree back to markup — the snapshot `showDiffView` takes. */
    get innerHTML(): string { return encode(this.ownText) + serialize(this.children); }

    /** Drops the current subtree and parses fresh, identity-new children. */
    set innerHTML(html: string) {
        this.detachChildren();
        this.ownText = '';
        parseInto(this, html);
    }

    addEventListener(type: string, fn: (ev: SyntheticEvent) => void): void {
        const arr = this.eventListeners.get(type) ?? [];
        arr.push(fn);
        this.eventListeners.set(type, arr);
    }
    removeEventListener(type: string, fn: (ev: SyntheticEvent) => void): void {
        const arr = this.eventListeners.get(type);
        if (!arr) { return; }
        const i = arr.indexOf(fn);
        if (i >= 0) { arr.splice(i, 1); }
    }
    listenersFor(type: string): Array<(ev: SyntheticEvent) => void> {
        return this.eventListeners.get(type) ?? [];
    }
    /** The event types something listens to on this very element. */
    listenedTypes(): string[] {
        return [...this.eventListeners].filter(([, list]) => list.length > 0).map(([type]) => type);
    }
    /** Real-DOM-matching enough: builds its OWN event (never assigns `ev.target` — Node's
     * global `Event.target` is a read-only getter) and bubbles it like `fire`. */
    dispatchEvent(ev: { type: string }): boolean {
        bubble(this, { type: ev.type, target: this });
        return true;
    }
    appendChild(child: ElementStub): ElementStub { return this.insertBefore(child, null); }
    remove(): void {
        const siblings = this.parentElement?.children;
        siblings?.splice(siblings.indexOf(this), 1);
        this.parentElement = null;
    }
    /** Cuts the children off: what a script still holds of them no longer reaches this tree. */
    private detachChildren(): void {
        this.children.forEach((c) => { c.parentElement = null; });
        this.children = [];
    }
    closest(sel: string): ElementStub | null {
        let node: ElementStub | null = this;
        while (node) {
            if (matches(node, sel)) { return node; }
            node = node.parentElement;
        }
        return null;
    }
    querySelector(sel: string): ElementStub | null { return findFirst(this, sel); }
    querySelectorAll(sel: string): ElementStub[] { return findAll(this, sel); }
    getBoundingClientRect(): { top: number; left: number; width: number; height: number } {
        return { top: 0, left: 0, width: 300, height: 600 };
    }
    setPointerCapture(): void { /* not asserted */ }
    releasePointerCapture(): void { /* not asserted */ }
    focus(): void { /* not asserted */ }
}

interface SyntheticEvent {
    type: string;
    target: ElementStub;
    defaultPrevented?: boolean;
    preventDefault?: () => void;
    [extra: string]: unknown;
}

/** Walks `target` → root calling each listener, as a bubbling DOM event would. */
function bubble(target: ElementStub, event: SyntheticEvent): void {
    let node: ElementStub | null = target;
    while (node) {
        for (const listener of node.listenersFor(event.type)) { listener(event); }
        node = node.parentElement;
    }
}

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" };

/** Markup → text. An entity the views do not write stays as it is. */
function decode(markup: string): string {
    return markup.replace(/&(#?\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole);
}

/** Text → markup, for {@link serialize}. */
function encode(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Parses double-quoted attributes and attributes without a value (`hidden`, `disabled`). */
function parseAttrs(raw: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([a-zA-Z_:][-\w:.]*)(?:\s*=\s*"([^"]*)")?/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) { attrs[m[1]] = decode(m[2] ?? ''); }
    return attrs;
}

/** Appends a text run to the currently-open element's own text. */
function appendText(stack: ElementStub[], markup: string): void {
    const text = decode(markup);
    const el = stack.at(-1)!;
    el.ownText += text;
    // Real DOM: a <textarea>'s initial value is its text content.
    if (el.tagName === 'textarea') { el.value += text; }
}

/** Pops `stack` when a closing tag matches the currently-open element. */
function closeTag(stack: ElementStub[], tag: string): void {
    if (stack.length > 1 && stack.at(-1)!.tagName === tag) { stack.pop(); }
}

/** Parses an HTML fragment into fresh (identity-new) children of `parent`.
 * Plain text between tags becomes the currently-open element's `ownText` — this
 * element's own direct text runs only, not a recursive join. `textContent`
 * is the separate, real-DOM-matching getter that joins `ownText` plus every descendant's
 * `textContent` recursively — so a row whose label lives in a child `span` still reads
 * back correctly through `.textContent` even though `ownText` itself stays leaf-local. */
function parseInto(parent: ElementStub, html: string): void {
    const stack: ElementStub[] = [parent];
    const tagRe = /<(\/)?([a-zA-Z][\w-]*)([^<>]*)>/g;
    let m: RegExpExecArray | null;
    let lastIndex = 0;
    while ((m = tagRe.exec(html)) !== null) {
        appendText(stack, html.slice(lastIndex, m.index));
        lastIndex = tagRe.lastIndex;
        const [, closing, rawTag, rest] = m;
        const tag = rawTag.toLowerCase();
        if (closing) {
            closeTag(stack, tag);
            continue;
        }
        const el = stack.at(-1)!.appendChild(new ElementStub(tag, parseAttrs(rest)));
        const selfClosing = rest.trimEnd().endsWith('/') || VOID_TAGS.has(tag);
        if (!selfClosing) { stack.push(el); }
    }
    appendText(stack, html.slice(lastIndex));
}

/** Serializes an element tree back to markup (the mirror of {@link parseInto}). An element's
 * text comes before its children, wherever it stood: this model keeps no text nodes. */
function serialize(nodes: ElementStub[]): string {
    return nodes.map((n) => {
        const attrStr = Object.entries(n.attrs).map(([k, v]) => `${k}="${encode(v)}"`).join(' ');
        const open = attrStr ? `<${n.tagName} ${attrStr}>` : `<${n.tagName}>`;
        if (VOID_TAGS.has(n.tagName)) { return open; }
        return `${open}${encode(n.ownText)}${serialize(n.children)}</${n.tagName}>`;
    }).join('');
}

/** One compound selector: what a single element must have. */
interface Compound {
    readonly tag?: string;
    readonly ids: readonly string[];
    readonly classes: readonly string[];
    readonly attrs: ReadonlyArray<readonly [name: string, value: string | undefined]>;
}

/**
 * Reads the selector forms the client scripts use: a tag, `#id`, `.class`, `[attr]` and
 * `[attr="value"]`, joined to a compound (`.create-row[data-type]`), as descendants (`.a .b`)
 * and as a list (`.a, .b`). Anything else throws: a selector that quietly matched nothing
 * would make a wired control look silent.
 *
 * @param selector - The selector as the script spells it.
 * @returns For each entry of the list its compounds, outermost first.
 *
 * @example
 * parseSelector('.a .b[x], p').length; // → 2
 */
function parseSelector(selector: string): Compound[][] {
    const partRe = /(\s*,\s*|\s+)|([a-zA-Z][\w-]*)|#([-\w]+)|\.([-\w]+)|\[([-\w:.]+)(?:="([^"]*)")?]/y;
    const fail = (): never => { throw new Error(`The DOM harness does not support the selector ${JSON.stringify(selector)}`); };
    type Open = { tag?: string; ids: string[]; classes: string[]; attrs: Array<readonly [string, string | undefined]> };
    const list: Open[][] = [[]];
    let open: Open | undefined;
    const text = selector.trim();
    while (partRe.lastIndex < text.length) {
        const m = partRe.exec(text) ?? fail();
        const [, gap, tag, id, cls, attr, value] = m;
        if (gap !== undefined) {
            if (!open) { fail(); }
            open = undefined;
            if (gap.includes(',')) { list.push([]); }
            continue;
        }
        if (tag !== undefined && open) { fail(); }
        if (!open) { open = { ids: [], classes: [], attrs: [] }; list.at(-1)!.push(open); }
        if (tag !== undefined) { open.tag = tag.toLowerCase(); }
        if (id !== undefined) { open.ids.push(id); }
        if (cls !== undefined) { open.classes.push(cls); }
        if (attr !== undefined) { open.attrs.push([attr, value]); }
    }
    return open ? list : fail();
}

/** Tests one element against one compound, without looking at its ancestors. */
function matchesCompound(el: ElementStub, c: Compound): boolean {
    return (c.tag === undefined || c.tag === el.tagName)
        && c.ids.every((id) => el.id === id)
        && c.classes.every((name) => el.classList.contains(name))
        && c.attrs.every(([name, value]) => name in el.attrs && (value === undefined || el.attrs[name] === value));
}

/**
 * Tests an element against a selector (see {@link parseSelector}).
 *
 * @example
 * matches(row, '.create-row[data-type]')  // → true only with BOTH the class and the attr
 */
function matches(el: ElementStub, selector: string): boolean {
    return parseSelector(selector).some((compounds) => {
        const outer = [...compounds];
        if (!matchesCompound(el, outer.pop()!)) { return false; }
        for (let node = el.parentElement; node && outer.length > 0; node = node.parentElement) {
            if (matchesCompound(node, outer.at(-1)!)) { outer.pop(); }
        }
        return outer.length === 0;
    });
}

/** The first element under `node`, in document order, that passes the test. */
function findBy(node: ElementStub, test: (el: ElementStub) => boolean): ElementStub | null {
    for (const c of node.children) {
        const found = test(c) ? c : findBy(c, test);
        if (found) { return found; }
    }
    return null;
}
function findFirst(node: ElementStub, sel: string): ElementStub | null {
    parseSelector(sel);  // throws on an unsupported selector even where there is nothing to match
    return findBy(node, (el) => matches(el, sel));
}
function findAll(node: ElementStub, sel: string, out: ElementStub[] = []): ElementStub[] {
    parseSelector(sel);
    for (const c of node.children) {
        if (matches(c, sel)) { out.push(c); }
        findAll(c, sel, out);
    }
    return out;
}

/** A permissive stand-in for any id the harness was not asked to seed — never `null`, so an
 * unguarded `document.getElementById(x).addEventListener(...)` on a non-seeded id does not throw.
 * Shape borrowed from `webview-script-executes.test.ts`'s `stubElement()`. */
function permissiveStub(): Record<string, unknown> {
    return {
        addEventListener: () => { /* not asserted */ },
        removeEventListener: () => { /* not asserted */ },
        appendChild: () => { /* not asserted */ },
        remove: () => { /* not asserted */ },
        setPointerCapture: () => { /* not asserted */ },
        releasePointerCapture: () => { /* not asserted */ },
        getBoundingClientRect: () => ({ top: 0, left: 0, width: 300, height: 600 }),
        querySelector: () => null,
        querySelectorAll: () => [],
        closest: () => null,
        focus: () => { /* not asserted */ },
        click: () => { /* not asserted */ },
        classList: { contains: () => false, add: () => { /* not asserted */ }, remove: () => { /* not asserted */ }, toggle: () => false },
        dataset: {},
        style: { setProperty: () => { /* not asserted */ }, display: '' },
        innerHTML: '',
        textContent: '',
        value: '',
        hidden: false,
        checked: false,
        files: [],
    };
}

// ── Public surface ───────────────────────────────────────────────────────────

/** The handle a test drives a running client script through. */
export interface WebviewDom {
    /** Looks up the current live element for a selector (`#id`, `.class`, `[attr]`, `[attr="value"]`) — `null` if absent, so a test's `.value`/`.textContent`/`.classList` read needs no call-site cast. */
    el(selector: string): ElementStub | null;
    /** Every live element matching a selector, in document order — the harness's
     * `document.querySelectorAll`, exposed so a test can assert a *count* or *membership*
     * across all matches rather than only the first (`el` picks first-in-document-order,
     * which cannot prove a negative when several elements share a selector). */
    all(selector: string): ElementStub[];
    /** Acts as the user would: dispatches a DOM event at `target`, bubbling through `parentElement`.
     * Nothing happens on a disabled control; a missing target throws. */
    fire(target: unknown, type: string, init?: Record<string, unknown>): void;
    /** Delivers a `window.addEventListener('message', ...)` event, as the extension host would post one. */
    dispatch(message: Record<string, unknown>): void;
    /** Target for `fire` that reaches only what listens on `document`. */
    readonly document: ElementStub;
    /** The page's `<html>`: read `styleProps` for what a script set on it. */
    readonly documentElement: ElementStub;
    /** Every `vscode.postMessage(...)` call the script made, in order. */
    posted: Array<Record<string, unknown>>;
    /** Every `vscode.setState(...)` call the script made, in order — proves persistence happened without needing a real dispose/reload round-trip. */
    stateWrites: unknown[];
}

/** How a page is run. */
export interface WebviewDomOptions {
    /** Initial markup; every id the script dereferences unguarded at load must be present. */
    readonly seedHtml: string;
    /** Client-JS bundle, e.g. `PREVIEW_CLIENT_JS`. */
    readonly script: string;
    /** What `vscode.getState()` returns. */
    readonly state?: { mode?: unknown; query?: unknown };
    /** What a paste finds on the clipboard. */
    readonly clipboardText?: string;
    /** `getElementById` of a missing id gives `null`, as a browser does, not a permissive stub. */
    readonly strictIds?: boolean;
    /** Replaces the real timers, so that a debounced post needs no waiting. */
    readonly timers?: { setTimeout(fn: () => void, ms?: number): unknown; clearTimeout(id: unknown): void };
}

/**
 * Builds a `WebviewDom` running `opts.script` against `opts.seedHtml`.
 *
 * @param opts.seedHtml - Initial markup; every id the script dereferences unguarded at
 *   load must be present here or the script throws during setup.
 * @param opts.script   - Client-JS bundle (e.g. `PREVIEW_CLIENT_JS`).
 * @param opts.state    - Optional — what `vscode.getState()` returns, simulating a
 *   persisted-state seed from a prior session. Optional because W1 reaches this harness
 *   exclusively through `makePreviewDom()`, which passes no `state`; a mandatory field
 *   would break that preset.
 * @returns A `WebviewDom` handle for driving and inspecting the running script.
 *
 * @example
 * const dom = makeWebviewDom({ seedHtml: '<button id="x"></button>', script: '...' });
 * dom.fire(dom.el('#x'), 'click');
 */
export function makeWebviewDom(opts: WebviewDomOptions): WebviewDom {
    const root = new ElementStub('root', {});
    parseInto(root, opts.seedHtml);
    const documentElement = new ElementStub('html', {});

    const posted: Array<Record<string, unknown>> = [];
    const winListeners = new Map<string, Array<(ev: { data: unknown }) => void>>();

    const doc = {
        getElementById: (id: string): unknown => findBy(root, (el) => el.id === id) ?? (opts.strictIds ? null : permissiveStub()),
        querySelector: (sel: string): ElementStub | null => findFirst(root, sel),
        querySelectorAll: (sel: string): ElementStub[] => findAll(root, sel),
        createElement: (tag: string): ElementStub => new ElementStub(tag, {}),
        createRange: () => ({
            setStart: () => { /* stub */ },
            setEnd: () => { /* stub */ },
            collapse: () => { /* stub */ },
            selectNodeContents: () => { /* stub */ },
            toString: () => '',
        }),
        execCommand: () => true,
        // `root` tops every parent chain, so what bubbles up arrives here.
        addEventListener: (type: string, listener: (ev: SyntheticEvent) => void): void => { root.addEventListener(type, listener); },
        body: permissiveStub(),
        documentElement,
    };

    const win = {
        addEventListener: (type: string, fn: (ev: { data: unknown }) => void): void => {
            // `dispatch` delivers only `message`: anything else would be wired and look silent.
            if (type !== 'message') { throw new Error(`The DOM harness cannot fire a window "${type}" event`); }
            const arr = winListeners.get(type) ?? [];
            arr.push(fn);
            winListeners.set(type, arr);
        },
        // `getRangeAt`/`rangeCount` included because the harness passes REAL timers
        // (`:423`), so `CODE_BLOCK_CLIENT_JS`'s debounced `scheduleRender` actually
        // fires ~150ms after an `input` — by which time the test that fired it has
        // usually finished, landing the throw as an uncaught exception attributed
        // to whatever suite happens to be running. `rangeCount: 0` makes
        // `getCaretOffset` take its documented early-return instead.
        getSelection: () => ({
            rangeCount: 0,
            getRangeAt: () => null,
            removeAllRanges: () => { /* stub */ },
            addRange: () => { /* stub */ },
        }),
        getComputedStyle: () => ({ getPropertyValue: () => '' }),
        innerWidth: 300,
        innerHeight: 600,
        screen: { availWidth: 1920, availHeight: 1080 },
        clipboardData: { getData: (): string => opts.clipboardText ?? '' },
    };

    const stateWrites: unknown[] = [];
    const vscode = {
        postMessage: (m: Record<string, unknown>): void => { posted.push(m); },
        getState: (): unknown => opts.state,
        setState: (s: unknown): void => { stateWrites.push(s); },
    };

    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const fn = new Function('vscode', 'document', 'window', 'setTimeout', 'clearTimeout', opts.script);
    // Real timers — a debounced post (W1's T1.2) never fires against a no-op stub.
    fn(vscode, doc, win, opts.timers?.setTimeout ?? setTimeout, opts.timers?.clearTimeout ?? clearTimeout);

    return {
        el: (selector: string): ElementStub | null => findFirst(root, selector),
        all: (selector: string): ElementStub[] => findAll(root, selector),
        fire: (target: unknown, type: string, init?: Record<string, unknown>): void => {
            if (!target) { throw new Error(`fire(${type}): no element; does the selector match?`); }
            for (let el: ElementStub | null = target as ElementStub; el; el = el.parentElement) {
                if (el.disabled) { return; }  // a user cannot act on it, nor on what is inside it
            }
            const event: SyntheticEvent = { ...init, type, target: target as ElementStub, defaultPrevented: false };
            event.preventDefault = (): void => { event.defaultPrevented = true; };
            bubble(target as ElementStub, event);
        },
        dispatch: (message: Record<string, unknown>): void => {
            for (const listener of winListeners.get('message') ?? []) { listener({ data: message }); }
        },
        document: root,
        documentElement,
        posted,
        stateWrites,
    };
}

/**
 * Runs a whole page as the webview would: its `<body>` as markup, its `<script>` blocks as
 * the script. A page declares `const vscode = acquireVsCodeApi()`, so the script gets that
 * function and runs inside a block of its own.
 *
 * @param html - The page a view returns.
 * @param opts - Everything of {@link makeWebviewDom} but markup and script.
 * @returns The handle for the running page.
 *
 * @example
 * const dom = makePageDom(renderVarSetFormHtml(payload, [], 'csp', 'n', 'edit'));
 * dom.fire(dom.el('#vsfSave'), 'click');
 */
export function makePageDom(html: string, opts: Omit<WebviewDomOptions, 'seedHtml' | 'script'> = {}): WebviewDom {
    const scripts = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g), m => `{${m[1]}\n}`);
    const seedHtml = html.slice(Math.max(html.indexOf('<body'), 0)).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
    return makeWebviewDom({ ...opts, seedHtml, script: `const acquireVsCodeApi = () => vscode;\n${scripts.join('\n')}` });
}

/** Seed markup mirroring `preview.render.ts`'s `#varsSection` block plus every id
 * `PREVIEW_CLIENT_JS` dereferences unguarded at load (`#insertBtn`, `#copyBtn`, `#editBtn`,
 * `#cancelBtn`, `#codeWrapper`). One variable, `VK-host`, is enough to exercise the flow. */
const PREVIEW_SEED_HTML = `
  <div id="varsSection">
    <div class="inputs" id="varInputs">
      <div class="input-row">
        <label for="v-VK-host">Host</label>
        <input id="v-VK-host" data-var="VK-host" type="text" value="" placeholder="Host">
      </div>
    </div>
  </div>
  <button id="insertBtn">Insert</button>
  <button id="copyBtn">Copy</button>
  <button id="editBtn">Edit</button>
  <button id="cancelBtn">Cancel</button>
  <div id="codeWrapper"></div>
`;

/** One-line preset over {@link makeWebviewDom} for the preview panel's own client script. */
export function makePreviewDom(): WebviewDom {
    return makeWebviewDom({ seedHtml: PREVIEW_SEED_HTML, script: PREVIEW_CLIENT_JS });
}
