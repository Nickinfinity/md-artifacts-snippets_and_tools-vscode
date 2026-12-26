import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { DestinationPicker, type WorkspaceFolders } from '../src/delivery/destination-picker.js';
import { FolderBrowser, type FolderFiles, type ListWindow } from '../src/delivery/folder-browser.js';
import { VsChoicePrompt, type ChoicePrompt } from '../src/ports/choice-prompt.js';

/**
 * T4 — destination resolution from an Explorer URI (D2): `FolderBrowser.folderOf` decides the
 * folder of a place, `DestinationPicker` falls back to browsing and asks among candidates.
 */

/** A browser over a file system whose `stat` answers one type. */
class Stubbed {
    static browser(type: vscode.FileType): FolderBrowser {
        return new FolderBrowser({} as ListWindow, { ask: () => Promise.resolve(undefined) },
            { stat: () => Promise.resolve({ type }) } as unknown as FolderFiles);
    }
}

/** Records what the picker asked the browser, and answers it. */
class FakeBrowser {
    readonly walked: string[] = [];
    readonly browse = (root: vscode.Uri): Promise<vscode.Uri | undefined> => {
        this.walked.push(root.fsPath);
        return Promise.resolve(vscode.Uri.joinPath(root, 'walked'));
    };
    readonly folderOf = (): Promise<undefined> => Promise.resolve(undefined);  // the stat failed
}

function makeTmpDir(): vscode.Uri {
    return vscode.Uri.file(fs.mkdtempSync(path.join(os.tmpdir(), 'tmpl-dest-test-')));
}

// ── classifyDestination, now `folderOf` ───────────────────────────────────────────────────

suite('classifyDestination', () => {

    const dir = vscode.Uri.file('/ws/src/components');
    const file = vscode.Uri.file('/ws/src/components/Button.tsx');

    test('a Directory is returned unchanged', async () => {
        assert.strictEqual(
            (await Stubbed.browser(vscode.FileType.Directory).folderOf(dir))?.fsPath,
            dir.fsPath,
        );
    });

    test('a File resolves to its parent directory', async () => {
        assert.strictEqual(
            (await Stubbed.browser(vscode.FileType.File).folderOf(file))?.fsPath,
            dir.fsPath,
        );
    });

    test('a symlink-to-directory is treated as a directory (Directory bit set)', async () => {
        const t = vscode.FileType.SymbolicLink | vscode.FileType.Directory;
        assert.strictEqual((await Stubbed.browser(t).folderOf(dir))?.fsPath, dir.fsPath);
    });

    test('a symlink-to-file resolves to its parent (no Directory bit)', async () => {
        const t = vscode.FileType.SymbolicLink | vscode.FileType.File;
        assert.strictEqual((await Stubbed.browser(t).folderOf(file))?.fsPath, dir.fsPath);
    });
});

suite('folderOf', () => {
    test('a place that vanished before the stat has no folder', async () => {
        const files = { stat: () => Promise.reject(new Error('gone')) } as unknown as FolderFiles;
        const browser = new FolderBrowser({} as ListWindow, { ask: () => Promise.resolve(undefined) }, files);
        assert.strictEqual(await browser.folderOf(vscode.Uri.file('/ws/gone.ts')), undefined);
    });
});

// ── resolveDestination, now `resolve` ──────────────────────────────

suite('resolveDestination — URI present', () => {

    const destinations = new DestinationPicker(
        new FolderBrowser(vscode.window, { ask: () => Promise.resolve(undefined) }, vscode.workspace.fs),
        new VsChoicePrompt(vscode.window), vscode.workspace);

    test('a directory URI resolves to itself', async () => {
        const d = makeTmpDir();
        const resolved = await destinations.resolve(d);
        assert.strictEqual(resolved?.fsPath, d.fsPath);
    });

    test('a file URI resolves to its parent directory', async () => {
        const d = makeTmpDir();
        const fileUri = vscode.Uri.joinPath(d, 'note.txt');
        await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode('x'));
        const resolved = await destinations.resolve(fileUri);
        assert.strictEqual(resolved?.fsPath, d.fsPath);
    });
});

suite('DestinationPicker', () => {

    const root = vscode.Uri.file('/ws');
    const candidates = [{ relPath: 'src/app', label: 'src/app', detail: 'd' }, { relPath: '', label: '/', detail: 'e' }];
    const open: WorkspaceFolders = {
        workspaceFolders: [{ uri: root, name: 'ws', index: 0 }],
        getWorkspaceFolder: uri => uri.path.startsWith('/ws') ? { uri: root, name: 'ws', index: 0 } : undefined,
    };
    const closed: WorkspaceFolders = { workspaceFolders: undefined, getWorkspaceFolder: () => undefined };
    /** A choice that picks the row at `index`, or nothing. */
    const picking = (index: number): ChoicePrompt => ({ ask: items => Promise.resolve(items[index]) });

    test('a place that cannot be read, and no place, browse the first workspace folder', async () => {
        const browser = new FakeBrowser();
        const destinations = new DestinationPicker(browser, picking(0), open);
        await destinations.resolve(vscode.Uri.file('/ws/gone'));
        await destinations.resolve(undefined);
        assert.deepStrictEqual(browser.walked, [root.fsPath, root.fsPath]);
    });

    test('with no workspace open nothing is browsed', async () => {
        const browser = new FakeBrowser();
        assert.strictEqual(await new DestinationPicker(browser, picking(0), closed).resolve(undefined), undefined);
        assert.deepStrictEqual(browser.walked, []);
    });

    test('choose: a candidate, the workspace root, Browse… and dismissal', async () => {
        const browser = new FakeBrowser();
        const args = { workspaceRoot: root, candidates, targetName: 'a.ts' };
        const chosen = async (index: number): Promise<string | undefined> =>
            (await new DestinationPicker(browser, picking(index), open).choose(args))?.path;
        assert.deepStrictEqual([await chosen(0), await chosen(1), await chosen(3)], ['/ws/src/app', '/ws', undefined]);
        assert.deepStrictEqual(browser.walked, []);
        assert.strictEqual(await chosen(2), '/ws/walked');
    });

    test('workspaceOf gives the folder that holds a place', () => {
        const destinations = new DestinationPicker(new FakeBrowser(), picking(0), open);
        assert.strictEqual(destinations.workspaceOf(vscode.Uri.file('/ws/a'))?.path, '/ws');
        assert.strictEqual(destinations.workspaceOf(vscode.Uri.file('/other')), undefined);
    });
});
