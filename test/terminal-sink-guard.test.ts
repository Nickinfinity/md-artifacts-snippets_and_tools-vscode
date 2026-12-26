import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from './read-path-guard.test.js';
import { SendToTerminal } from '../src/delivery/send-to-terminal.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { VsTerminals } from '../src/ports/terminals.js';
import { ARTIFACTS } from '../src/types/constants.js';

// ponytail: stripComments is not string-aware: a `'**/*.md'` opens a false block comment and a `//`
// inside a string eats its line, so a sink placed there is hidden; aliased or bracket access
// (`t['sendText']`) evades the scan. A tokenizer would close it; not worth one for a grep guard.
const srcRoot = path.resolve(__dirname, '../../src');
const SINK = 'delivery/send-to-terminal.ts';
const PORT = 'ports/terminals.ts';

/** Recursively lists every `.ts` file under a directory. */
function tsFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { return tsFiles(full); }
        return e.name.endsWith('.ts') ? [full] : [];
    });
}

/** Comment-stripped `src`, keyed by `src`-relative POSIX path. */
const files = tsFiles(srcRoot).map(f => ({
    rel: path.relative(srcRoot, f).split(path.sep).join('/'),
    text: stripComments(fs.readFileSync(f, 'utf8')),
}));
const sink = files.find(f => f.rel === SINK)?.text ?? '';

/** Files containing a pattern, one entry per hit. */
const hits = (re: RegExp): string[] =>
    files.flatMap(f => Array.from(f.text.matchAll(re), () => f.rel));

suite('Terminal sink guard (T7.2)', () => {
    test('scan found real files', () => {
        assert.ok(files.length > 50, `only ${files.length} src files scanned`);
        assert.ok(sink.includes('class SendToTerminal'), 'sink file not found or empty');
    });

    test('(a) exactly one .sendText( / sendSequence in src, in send-to-terminal.ts', () => {
        assert.deepStrictEqual(hits(/\.sendText\(|sendSequence/g), [SINK]);
    });

    test('(b) createTerminal( only in the port, once', () => {
        assert.deepStrictEqual(hits(/\bcreateTerminal\(/g), [PORT]);
    });

    test('(c) SendToTerminal refuses containsEscape before a terminal is opened', async () => {
        let created = 0, reported = 0;
        const action = new SendToTerminal(
            { ask: () => Promise.resolve(true) },
            { report: () => { reported++; } },
            new KindPresenter(ARTIFACTS),
            new VsTerminals({ activeTerminal: undefined, createTerminal: () => { created++; return assert.fail('a terminal was opened'); } }),
        );
        await action.deliver({ text: 'a\n\x1b[31mb', warnings: [], containsEscape: true }, { type: 'Command', editor: undefined });
        assert.strictEqual(created, 0);
        assert.strictEqual(reported, 1);
    });
});
