import * as assert from 'node:assert';
import { FolderBrowser } from '../src/delivery/folder-browser.js';

/** New-folder name rules (moved beside the folder picker by W5 T5.7 — no engine write sees a folder name). */
suite('validateFolderName', () => {
    test('plain ASCII → ok', () => {
        assert.strictEqual(FolderBrowser.checkName('Web').ok, true);
    });

    test('unicode → ok', () => {
        assert.strictEqual(FolderBrowser.checkName('café').ok, true);
    });

    test('empty → reject', () => {
        assert.strictEqual(FolderBrowser.checkName('').ok, false);
    });

    test('dot . → reject (traversal)', () => {
        assert.strictEqual(FolderBrowser.checkName('.').ok, false);
    });

    test('dot-dot .. → reject (traversal)', () => {
        assert.strictEqual(FolderBrowser.checkName('..').ok, false);
    });

    test('contains / → reject (nested path)', () => {
        assert.strictEqual(FolderBrowser.checkName('a/b').ok, false);
    });

    test('contains \\ → reject (nested path)', () => {
        assert.strictEqual(FolderBrowser.checkName('a\\b').ok, false);
    });

    test('illegal char : → reject', () => {
        assert.strictEqual(FolderBrowser.checkName('a:b').ok, false);
    });

    test('reserved name CON → reject', () => {
        assert.strictEqual(FolderBrowser.checkName('CON').ok, false);
    });

    test('reserved name LPT3 → reject', () => {
        assert.strictEqual(FolderBrowser.checkName('lpt3').ok, false);
    });

    test('leading dot → reject', () => {
        assert.strictEqual(FolderBrowser.checkName('.hidden').ok, false);
    });

    test('trailing space → reject', () => {
        assert.strictEqual(FolderBrowser.checkName('name ').ok, false);
    });

    test('folder named foo.md → ok (no .md rejection for folders)', () => {
        assert.strictEqual(FolderBrowser.checkName('foo.md').ok, true);
    });
});
