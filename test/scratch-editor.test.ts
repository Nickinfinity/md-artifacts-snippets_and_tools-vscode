import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { LANGUAGE_TABLES, LanguageCatalog } from 'md-artifacts-client-lib-ts/core';
import { ScratchFiles } from '../src/shared/scratch-files.js';
import { ScratchEditor } from '../src/shared/scratch-editor.js';

/** `ScratchEditor` is the frame both block editors share: open, report saves, dispose once. */

const catalog = new LanguageCatalog(LANGUAGE_TABLES);

/** One editor over a fresh storage folder, on the real `vscode` unless a part is replaced. */
class Frame {
    readonly storage = vscode.Uri.file(fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-editor-test-')));
    readonly saved: [string, string | undefined][] = [];
    readonly editor: ScratchEditor;

    constructor(window: Pick<typeof vscode.window, 'showTextDocument'> = vscode.window) {
        const files = new ScratchFiles(this.storage, vscode.workspace.fs);
        this.editor = new ScratchEditor(files, catalog, window, vscode.workspace, vscode.languages);
    }

    open(baseName: string, language = 'javascript'): Promise<vscode.TextDocument | undefined> {
        return this.editor.open({
            subdir: 'edit',
            baseName,
            content: 'a',
            language: () => language,
            viewColumn: () => vscode.ViewColumn.One,
            onSaved: (code, changed) => { this.saved.push([code, changed]); },
        });
    }

    left(): string[] {
        const dir = path.join(this.storage.fsPath, 'edit');
        return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    }

    /** Appends `text` and saves; the save event has fired when this resolves. */
    async type(doc: vscode.TextDocument, text: string): Promise<void> {
        const edit = new vscode.WorkspaceEdit();
        edit.insert(doc.uri, doc.positionAt(doc.getText().length), text);
        await vscode.workspace.applyEdit(edit);
        await doc.save();
    }
}

suite('ScratchEditor', () => {
    teardown(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));

    test('opens the file with its language and reports each save, with no language while unchanged', async () => {
        const frame = new Frame();
        const doc = await frame.open('My Block');
        assert.strictEqual(doc?.languageId, 'javascript');
        assert.ok(doc.uri.fsPath.endsWith(path.join('edit', 'my-block.js')));
        await frame.type(doc, 'b');
        await frame.type(doc, 'c');
        assert.deepStrictEqual(frame.saved, [['ab', undefined], ['abc', undefined]]);
        await frame.editor.dispose();
    });

    test('a language the user changed is reported as its fence', async () => {
        const frame = new Frame();
        const doc = await frame.open('tab', 'javascript');
        const changed = await vscode.languages.setTextDocumentLanguage(doc!, 'typescriptreact');
        await frame.type(changed, 'b');
        assert.deepStrictEqual(frame.saved, [['ab', 'tsx']]);
        await frame.editor.dispose();
    });

    test('a language the host does not know is not set and not reported as a change', async () => {
        const frame = new Frame();
        const doc = await frame.open('odd', 'no-such-language');
        await frame.type(doc!, 'b');
        assert.deepStrictEqual(frame.saved, [['ab', undefined]]);
        await frame.editor.dispose();
    });

    test('dispose removes the file, stops the reports and may run twice', async () => {
        const frame = new Frame();
        const doc = await frame.open('gone');
        await frame.editor.dispose();
        await frame.editor.dispose();
        assert.deepStrictEqual(frame.left(), []);
        await frame.type(doc!, 'b');
        assert.deepStrictEqual(frame.saved, []);
    });

    test('dispose while the tab is still opening: saves are not reported', async () => {
        let editor: ScratchEditor | undefined;
        const frame = new Frame({
            showTextDocument: async (doc: vscode.TextDocument | vscode.Uri) => {
                await editor?.dispose();
                return vscode.window.showTextDocument(doc as vscode.TextDocument);
            },
        } as Pick<typeof vscode.window, 'showTextDocument'>);
        editor = frame.editor;
        const doc = await frame.open('late');
        await frame.type(doc!, 'b');
        assert.deepStrictEqual(frame.saved, []);
    });

    test('a second open removes the first file', async () => {
        const frame = new Frame();
        await frame.open('one');
        await frame.open('two');
        assert.deepStrictEqual(frame.left(), ['two.js']);
        await frame.editor.dispose();
    });

    test('a hostile name opens nothing and writes nothing', async () => {
        const frame = new Frame({ showTextDocument: () => Promise.reject(new Error('must not open')) });
        assert.strictEqual(await frame.open('../../x'), undefined);
        assert.deepStrictEqual(fs.readdirSync(frame.storage.fsPath), []);
    });

    test('a failed open leaves no file after dispose', async () => {
        const frame = new Frame({ showTextDocument: () => Promise.reject(new Error('no editor')) });
        await assert.rejects(frame.open('broken'), /no editor/);
        await frame.editor.dispose();
        assert.deepStrictEqual(frame.left(), []);
    });
});
