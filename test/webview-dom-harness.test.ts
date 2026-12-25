import * as assert from 'node:assert';
import type { ArtifactFormModel } from '../src/types/artifact-form.types.js';
import type { VarsEditPayload } from '../src/types/varset.types.js';
import { FORM_CLIENT_JS } from '../src/ui/panels/artifactForm/form.clientJs.js';
import { buildFormHtml } from '../src/ui/panels/artifactForm/form.html.js';
import { renderVarSetFormHtml } from '../src/ui/panels/varsetForm/varsetForm.render.js';
import { makePageDom, makeWebviewDom } from './webview-dom-harness.js';

/**
 * What the DOM harness must do like a browser, or a recording made with it is wrong:
 * a control that looks silent here would be frozen as silent (`golden-interactions.test.ts`).
 */

const model: ArtifactFormModel = {
    artifactType: 'Snippet', title: 'Demo', description: 'd', tags: [],
    blocks: [{ heading: '', description: '', code: 'x', language: 'typescript', vars: [] }],
};

const formPage = (): string => buildFormHtml({
    model, cspSource: 'csp', cssUri: 'a.css', nonce: 'n', codeBlockHtml: code => `<pre>${code}</pre>`, clientJs: FORM_CLIENT_JS,
});

const sets: VarsEditPayload = {
    title: 'Env', description: '', tags: [],
    subSets: [{ heading: 'Dev', description: '', pairs: [['VK-host', 'a']] }],
};

suite('webview DOM harness — real pages', () => {
    test('typing in the description of the artifact form posts markDirty', () => {
        const dom = makePageDom(formPage());
        const field = dom.el('.form-textarea');
        assert.ok(field, 'no description field');
        dom.fire(field, 'input');
        dom.fire(field, 'change');
        assert.ok(dom.posted.some(m => m['command'] === 'markDirty'), JSON.stringify(dom.posted));
    });

    test('"Add variable" in the variable-set form gives a second row', () => {
        const dom = makePageDom(renderVarSetFormHtml(sets, [], 'csp', 'n', 'edit'));
        assert.strictEqual(dom.all('.var-row').length, 1);
        dom.fire(dom.el('.add-var-row'), 'click');
        assert.strictEqual(dom.all('.var-row').length, 2);
    });

    test('a click on rename changes what is hidden', () => {
        const dom = makePageDom(renderVarSetFormHtml(sets, [], 'csp', 'n', 'edit'));
        const hidden = (): boolean[] => dom.all('.subset-group')[0].querySelectorAll('[data-role="heading"], .subset-heading').map(e => e.hidden);
        const before = hidden();
        dom.fire(dom.el('.subset-rename'), 'click');
        assert.notDeepStrictEqual(hidden(), before);
    });
});

suite('webview DOM harness — browser behaviour', () => {
    const run = (seedHtml: string, script: string, extra: object = {}) => makeWebviewDom({ seedHtml, script, ...extra });
    const post = (what: string): string => `vscode.postMessage({ command: ${what} });`;

    test('selectors: list in document order, tag, compound and descendant', () => {
        const dom = run('<table class="a" data-k="x, y"><tbody><tr id="r" class="b c"></tr></tbody></table><p class="b"></p>', '');
        assert.deepStrictEqual(dom.all('.b, .a').map(e => e.tagName), ['table', 'tr', 'p']);
        assert.strictEqual(dom.el('tbody')?.tagName, 'tbody');
        assert.strictEqual(dom.el('table[data-k="x, y"]')?.tagName, 'table');
        assert.deepStrictEqual(dom.all('.a .b').map(e => e.tagName), ['tr']);
        assert.strictEqual(dom.all('tr#r.b.c').length, 1);
    });

    for (const bad of ['.a > .b', '.a:hover', '*', '', '[a^="b"]', '.a,']) {
        test(`an unsupported selector throws: ${JSON.stringify(bad)}`, () => {
            assert.throws(() => run('<p class="a"></p>', '').all(bad), /selector/);
        });
    }

    test('attributes without a value are there: hidden, disabled, checked, selected', () => {
        const dom = run('<input id="i" disabled checked><p id="p" hidden></p>'
            + '<select id="s"><option value="a">A</option><option value="b" selected>B</option></select>', '');
        const i = dom.el('#i');
        assert.deepStrictEqual([i?.disabled, i?.checked, dom.el('#p')?.hidden, dom.el('#s')?.value], [true, true, true, 'b']);
    });

    test('a disabled control gets no click, neither fired nor through click()', () => {
        const dom = run('<button id="b" disabled></button>', `const b = document.getElementById('b'); b.addEventListener('click', function () { ${post("'hit'")} }); b.click();`);
        dom.fire(dom.el('#b'), 'click');
        assert.deepStrictEqual(dom.posted, []);
        dom.el('#b')!.disabled = false;
        dom.el('#b')!.click();
        assert.strictEqual(dom.posted.length, 1);
    });

    test('classList.toggle, with and without force', () => {
        const dom = run('<p id="p" class="a"></p>', '');
        const list = dom.el('#p')!.classList;
        assert.deepStrictEqual([list.toggle('a'), list.toggle('a'), list.toggle('a', true), list.toggle('b', false)], [false, true, true, false]);
        assert.strictEqual(dom.el('#p')?.className, 'a');
    });

    test('a listener on document gets what bubbles up, and can be fired at', () => {
        const dom = run('<p id="p"></p>', `document.addEventListener('keydown', function (ev) { ${post('ev.key')} });`);
        dom.fire(dom.el('#p'), 'keydown', { key: 'a' });
        dom.fire(dom.document, 'keydown', { key: 'b' });
        assert.deepStrictEqual(dom.posted.map(m => m['command']), ['a', 'b']);
    });

    test('strictIds: a missing id is null, as in a browser', () => {
        const script = post("document.getElementById('none') === null");
        assert.strictEqual(run('', script, { strictIds: true }).posted[0]['command'], true);
        assert.strictEqual(run('', script).posted[0]['command'], false);
    });

    test('timers can be injected', () => {
        const queue: Array<() => void> = [];
        const timers = { setTimeout: (fn: () => void) => queue.push(fn), clearTimeout: () => { /* none pending */ } };
        const dom = run('', `setTimeout(function () { ${post("'late'")} }, 300);`, { timers });
        assert.strictEqual(dom.posted.length, 0);
        queue.forEach(fn => fn());
        assert.strictEqual(dom.posted.length, 1);
    });

    test('a doubled id gives the first element, and an id is found wherever it was put', () => {
        const dom = run('<div id="a"><i id="x" class="one"></i></div><i id="x" class="two"></i>',
            "const n = document.createElement('b'); n.id = 'late'; const a = document.getElementById('a'); a.insertBefore(n, a.firstChild);");
        assert.strictEqual(dom.el('#x')?.className, 'one');
        assert.strictEqual(dom.el('#late')?.nextSibling?.id, 'x');
        dom.el('#a')!.remove();
        assert.deepStrictEqual([dom.el('#late'), dom.el('#x')?.className], [null, 'two']);
    });

    test('an id takes part in lists and descendants, and does not skip the check', () => {
        const dom = run('<div id="a"><i class="b"></i></div><p id="c"></p>', '');
        assert.deepStrictEqual(dom.all('#a .b, #c').map(e => e.tagName), ['i', 'p']);
        assert.strictEqual(dom.el('#a .b')?.tagName, 'i');
        assert.throws(() => dom.el('#a:hover'), /selector/);
    });

    test('a removed element is detached; a moved one leaves its old parent', () => {
        const dom = run('<div id="a"><button id="b"></button></div><div id="c"></div>', `document.getElementById('a').addEventListener('click', function () { ${post("'hit'")} });`);
        const b = dom.el('#b')!;
        dom.el('#c')!.appendChild(b);
        assert.deepStrictEqual([dom.el('#a')!.children.length, dom.el('#c')!.children.length], [0, 1]);
        dom.el('#a')!.appendChild(b);
        b.remove();
        dom.fire(b, 'click');
        assert.deepStrictEqual([b.parentElement, dom.posted.length], [null, 0]);
    });

    test('innerHTML keeps its text through a round trip, entities included', () => {
        const dom = run('<p id="p"><label title="a &quot;b&quot;">x &lt; y &amp; z</label></p>', '');
        const p = dom.el('#p')!;
        const label = (): unknown[] => [p.children[0].textContent, p.children[0].attrs['title']];
        const before = label();
        p.innerHTML = String(p.innerHTML);
        assert.deepStrictEqual([before, label()], [['x < y & z', 'a "b"'], ['x < y & z', 'a "b"']]);
    });

    test('type set by a script is the attribute too', () => {
        const dom = run('<p id="p"></p>', "const c = document.createElement('input'); c.type = 'checkbox'; document.getElementById('p').appendChild(c);");
        assert.strictEqual(dom.all('[type="checkbox"]').length, 1);
    });

    test('no user event reaches a disabled control or what is inside one', () => {
        const dom = run('<div id="d"><select id="s" disabled></select><button disabled><i id="i"></i></button></div>',
            `['change', 'click'].forEach(function (t) { document.getElementById('d').addEventListener(t, function () { ${post("'hit'")} }); });`);
        dom.fire(dom.el('#s'), 'change');
        dom.fire(dom.el('#i'), 'click');
        assert.deepStrictEqual(dom.posted, []);
    });

    test('firing at nothing throws; so does a window event nobody can fire', () => {
        assert.throws(() => run('', '').fire(null, 'click'), /no element/);
        assert.throws(() => run('', "window.addEventListener('resize', function () {});"), /resize/);
    });

    test('style properties set by a script can be read, also on documentElement', () => {
        const dom = run('', "document.documentElement.style.setProperty('--h', '40vh');");
        assert.deepStrictEqual(dom.documentElement.styleProps, { '--h': '40vh' });
    });

    test('an element names the events it listens to', () => {
        const dom = run('<p id="p"></p>', "document.getElementById('p').addEventListener('input', function () {});");
        assert.deepStrictEqual(dom.el('#p')?.listenedTypes(), ['input']);
    });

    test('hidden follows the attribute however it is set, and inserting before itself moves nothing', () => {
        const dom = run('<div id="d"><i id="a"></i><i id="b"></i></div>', "document.getElementById('a').setAttribute('hidden', '');");
        assert.strictEqual(dom.el('#a')?.hidden, true);
        dom.el('#d')!.insertBefore(dom.el('#a')!, dom.el('#a'));
        assert.deepStrictEqual(dom.all('i').map(e => e.id), ['a', 'b']);
    });
});
