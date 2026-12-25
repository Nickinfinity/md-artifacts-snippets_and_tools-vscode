import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Golden } from './golden.js';
import { SpanishTexts } from './spanish-texts.js';

type FormScript = typeof import('../src/ui/panels/artifactForm/form.clientJs.js');

/** Loads the artifact form's script the way a golden does: a fresh `require`. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const loadFormScript = (): string => (require('../src/ui/panels/artifactForm/form.clientJs.js') as FormScript).FORM_CLIENT_JS;

suite('Golden', () => {
    let dir: string;
    setup(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golden-')); });
    teardown(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    test('a missing golden fails and writes nothing', () => {
        assert.throws(() => new Golden(dir, {}).assert('page.html', '<p>a</p>'), /UPDATE_GOLDEN/);
        assert.deepStrictEqual(fs.readdirSync(dir), []);
    });

    test('UPDATE_GOLDEN=1 writes; the same text then passes and one changed character fails', () => {
        new Golden(dir, { UPDATE_GOLDEN: '1' }).assert('page.html', '<p>a</p>');
        const golden = new Golden(dir, {});
        golden.assert('page.html', '<p>a</p>');
        assert.throws(() => golden.assert('page.html', '<p>b</p>'), assert.AssertionError);
    });

    test('any other value of UPDATE_GOLDEN does not write', () => {
        assert.throws(() => new Golden(dir, { UPDATE_GOLDEN: '0' }).assert('page.html', 'x'), /UPDATE_GOLDEN/);
    });

    test('nonce, CSP source and webview URIs become fixed words; the rest stays', () => {
        const page = (nonce: string, host: string): string =>
            `<meta content="style-src ${host} 'nonce-${nonce}'; script-src 'nonce-${nonce}'">`
            + `<link href="https://file%2B.vscode-resource.${host}/repo-${nonce}/src/ui/base.css"><script nonce="${nonce}">run()</script>`;
        new Golden(dir, { UPDATE_GOLDEN: '1' }).assert('page.html', page('Ab12', 'vscode-cdn.net'));
        new Golden(dir, {}).assert('page.html', page('Zz99', 'vscode-cdn.net'));
        const stored = fs.readFileSync(path.join(dir, 'page.html'), 'utf8');
        assert.ok(!stored.includes('Ab12'), stored);
        assert.ok(stored.includes('src/ui/base.css') && stored.includes('run()'), stored);
    });

    test('a script whose nonce is not the one of the CSP differs: a browser would not run it', () => {
        const page = (script: string): string => `<meta content="script-src 'nonce-Ab12'"><script nonce="${script}">run()</script>`;
        new Golden(dir, { UPDATE_GOLDEN: '1' }).assert('page.html', page('Ab12'));
        for (const wrong of ['', 'WRONG']) { assert.throws(() => new Golden(dir, {}).assert('page.html', page(wrong)), assert.AssertionError); }
    });

    test('a name that leaves the folder is refused', () => {
        assert.throws(() => new Golden(dir, { UPDATE_GOLDEN: '1' }).assert('../out.html', 'x'), /outside/);
    });
});

suite('SpanishTexts', () => {
    test('a script loaded during it is Spanish, and English again afterwards', () => {
        const before = loadFormScript();
        const spanish = new SpanishTexts().during(loadFormScript);
        assert.notStrictEqual(spanish, before);
        assert.ok(spanish.includes('El título es obligatorio.'), 'no Spanish text in the script');
        assert.strictEqual(loadFormScript(), before);
    });

    test('a load that throws still restores the texts and the modules', () => {
        const before = loadFormScript();
        const id = require.resolve('../src/ui/panels/artifactForm/form.clientJs.js');
        const cached = require.cache[id];
        assert.throws(() => new SpanishTexts().during(() => { loadFormScript(); throw new Error('boom'); }), /boom/);
        assert.strictEqual(require.cache[id], cached, 'the module of before is not back in the cache');
        assert.strictEqual(loadFormScript(), before);
    });
});
