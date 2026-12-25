import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Where every golden lives. Tests run from `dist/test`, the files stay in the source tree. */
const SNAPSHOT_ROOT = path.resolve(__dirname, '../../test/snapshots');

/**
 * Compares a text with its stored file, byte for byte. A missing file fails: a golden that
 * writes itself on the first run would accept whatever the code gives that day.
 *
 * Pattern: Memento (caretaker)
 *
 * @example
 * new Golden('main-pane').assert('idle.html', renderIdleHtml(items, [], 'csp', 'n'));
 */
export class Golden {
    private readonly root: string;

    /**
     * @param folder - Folder under `test/snapshots`, or an absolute path.
     * @param env    - Where `UPDATE_GOLDEN` is read; only the value `1` writes.
     *
     * @example
     * new Golden('panels');
     */
    constructor(folder: string, private readonly env: NodeJS.ProcessEnv = process.env) {
        this.root = path.resolve(SNAPSHOT_ROOT, folder);
    }

    /**
     * Asserts that `text` equals the stored file, after {@link normalise}.
     *
     * @param name - File name inside the folder, with its extension.
     * @param text - What the code gives now.
     * @returns Nothing; it throws on a missing file and on any difference.
     *
     * @example
     * golden.assert('settings.html', html);
     */
    assert(name: string, text: string): void {
        const file = path.resolve(this.root, name);
        if (!file.startsWith(this.root + path.sep)) { throw new Error(`Golden "${name}" lies outside ${this.root}`); }
        const actual = this.normalise(text);
        if (this.env['UPDATE_GOLDEN'] === '1') {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, actual, 'utf8');
            return;
        }
        assert.ok(fs.existsSync(file), `No golden ${file}. Run with UPDATE_GOLDEN=1, then read the file before you commit it.`);
        assert.strictEqual(actual, fs.readFileSync(file, 'utf8'), `${name} differs from its golden`);
    }

    /**
     * Puts fixed words where a page differs per run or per machine: nonce, webview URI, CSP source.
     *
     * @param text - The page.
     * @returns The page with `NONCE`, `WEBVIEW-ROOT` and `CSP-SOURCE`.
     *
     * @example
     * this.normalise(`<script nonce="a1">`); // → `<script nonce="NONCE">`
     */
    private normalise(text: string): string {
        // Only the nonce the CSP allows: a script with another one is dead, and has to show as a difference.
        const nonce = /'nonce-([^']+)'/.exec(text)?.[1];
        const page = nonce === undefined ? text
            : text.replaceAll(`'nonce-${nonce}'`, "'nonce-NONCE'").replaceAll(`nonce="${nonce}"`, 'nonce="NONCE"');
        return page
            .replace(/https:\/\/[^"'\s]*vscode-resource[^"'\s]*?(?=\/src\/ui\/)/g, 'WEBVIEW-ROOT')
            .replace(/https:\/\/\*\.vscode-cdn\.net/g, 'CSP-SOURCE');
    }
}
