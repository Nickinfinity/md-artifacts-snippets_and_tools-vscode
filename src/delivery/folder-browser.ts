import * as path from 'node:path';
import * as vscode from 'vscode';
import { VaultPath } from 'md-artifacts-client-lib-ts/core';
import type { InputPrompt } from '../ports/input-prompt.js';

/**
 * The verdict on a typed name; the reason is shown as it is.
 *
 * Pattern: Value Object
 *
 * @example
 * const verdict: NameCheck = { ok: false, reason: 'Name cannot be empty' };
 */
export type NameCheck = { ok: true } | { ok: false; reason: string };

/** The window call the browser makes. */
export type ListWindow = Pick<typeof vscode.window, 'createQuickPick'>;

/** The file-system calls the browser makes. */
export type FolderFiles = Pick<vscode.FileSystem, 'readDirectory' | 'createDirectory' | 'stat'>;

/**
 * One row of the folder list: a folder, or one of the three actions.
 *
 * Pattern: DTO
 *
 * @example
 * const row: FolderItem = { label: '..', isBack: true };
 */
interface FolderItem extends vscode.QuickPickItem {
    readonly uri?: vscode.Uri;
    readonly isUse?: boolean;
    readonly isNew?: boolean;
    readonly isBack?: boolean;
}

/**
 * Where one call of `browse` stands.
 *
 * Pattern: DTO
 *
 * @example
 * const walk: Walk = { root, folder: root, back: [] };
 */
interface Walk {
    readonly root: vscode.Uri;
    folder: vscode.Uri;
    readonly back: vscode.Uri[];
}

/**
 * Walks the folders under a root (workspace or vault) in a QuickPick, and says which
 * folder a place belongs to. It never leaves the root, and keeps nothing between two calls.
 *
 * Pattern: Iterator
 *
 * @example
 * const browser = new FolderBrowser(vscode.window, new VsInputPrompt(vscode.window), vscode.workspace.fs);
 * const folder = await browser.browse(root);
 */
export class FolderBrowser {
    private static readonly ILLEGAL = /[\\/:*?"<>|]/;
    private static readonly CONTROL = /[\x00-\x1F\x7F]/;
    private static readonly RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

    /**
     * @param window - The part of `vscode.window` that makes the list.
     * @param input - Asks for the name of a new folder.
     * @param files - The workspace file system.
     * @example
     * new FolderBrowser(vscode.window, input, vscode.workspace.fs);
     */
    constructor(
        private readonly window: ListWindow,
        private readonly input: InputPrompt,
        private readonly files: FolderFiles,
    ) {}

    /**
     * The name rules files and folders share.
     *
     * @param name - The name as typed.
     * @returns The first rule it breaks, or `{ ok: true }`.
     * @example
     * FolderBrowser.checkCommonName('CON'); // { ok: false, reason: 'Reserved system name (…)' }
     */
    static checkCommonName(name: string): NameCheck {
        if (name.trim().length === 0) {
            return { ok: false, reason: 'Name cannot be empty' };
        }
        if (name.startsWith(' ') || name.endsWith(' ')) {
            return { ok: false, reason: 'Name cannot start or end with a space' };
        }
        if (name.startsWith('.') || name.endsWith('.')) {
            return { ok: false, reason: 'Name cannot start or end with a dot' };
        }
        if (FolderBrowser.ILLEGAL.exec(name)) {
            return { ok: false, reason: 'Name contains an illegal character (\\ / : * ? " < > |)' };
        }
        if (FolderBrowser.CONTROL.exec(name)) {
            return { ok: false, reason: 'Name contains a control character' };
        }
        if (FolderBrowser.RESERVED.exec(name)) {
            return { ok: false, reason: 'Reserved system name (CON, PRN, AUX, NUL, COM1-9, LPT1-9)' };
        }
        return { ok: true };
    }

    /**
     * The rules of a folder name: one segment, never `.` or `..`, and the shared rules.
     *
     * @param name - The name as typed.
     * @returns The first rule it breaks, or `{ ok: true }`.
     * @example
     * FolderBrowser.checkName('a/b').ok; // false
     */
    static checkName(name: string): NameCheck {
        if (name === '.' || name === '..') {
            return { ok: false, reason: 'Folder name cannot be "." or ".."' };
        }
        return FolderBrowser.checkCommonName(name);
    }

    /**
     * @param root - The folder that bounds.
     * @param candidate - The place to test.
     * @returns `true` when the candidate is the root or beneath it.
     * @example
     * FolderBrowser.isWithinRoot(root, vscode.Uri.file('/tmp/evil')); // false
     */
    static isWithinRoot(root: vscode.Uri, candidate: vscode.Uri): boolean {
        return VaultPath.isWithin(root.fsPath, candidate.fsPath);
    }

    /**
     * @param root - The browsed root.
     * @param folder - The folder shown.
     * @returns `/` at the root, else the POSIX path from the root.
     * @example
     * FolderBrowser.breadcrumb(root, vscode.Uri.joinPath(root, 'Web')); // 'Web'
     */
    static breadcrumb(root: vscode.Uri, folder: vscode.Uri): string {
        if (folder.fsPath === root.fsPath) { return '/'; }
        return path.relative(root.fsPath, folder.fsPath).replaceAll(path.sep, '/');
    }

    /**
     * @param entries - A directory listing.
     * @returns Its folders, without the dot folders, in the given order.
     * @example
     * FolderBrowser.subfolders([['Web', vscode.FileType.Directory], ['a.md', vscode.FileType.File]]);
     */
    static subfolders(entries: readonly [string, vscode.FileType][]): [string, vscode.FileType][] {
        return entries.filter(([name, type]) => (type & vscode.FileType.Directory) !== 0 && !name.startsWith('.'));
    }

    /**
     * The folder a place belongs to: a folder (or a link to one) is itself, anything else its parent.
     *
     * @param uri - The place.
     * @returns The folder, or `undefined` when the place cannot be read.
     * @example
     * await browser.folderOf(vscode.Uri.file('/ws/src/a.ts')); // /ws/src
     */
    async folderOf(uri: vscode.Uri): Promise<vscode.Uri | undefined> {
        try {
            // ponytail: recorded E-1 exception — stat only decides file vs directory; never artifact content.
            const { type } = await this.files.stat(uri);
            return (type & vscode.FileType.Directory) !== 0 ? uri : vscode.Uri.joinPath(uri, '..');
        } catch {
            return undefined;  // vanished between the click and the stat
        }
    }

    /**
     * Lets the user walk the folders under `root`, create new ones and pick one.
     *
     * @param root - The folder that bounds the walk.
     * @returns The picked folder (may be `root`), or `undefined` when dismissed.
     * @example
     * await browser.browse(vscode.Uri.joinPath(vaultRoot, 'Snippets'));
     */
    browse(root: vscode.Uri): Promise<vscode.Uri | undefined> {
        return new Promise(resolve => {
            const list = this.window.createQuickPick<FolderItem>();
            list.placeholder = vscode.l10n.t('Choose or create a destination folder');
            list.ignoreFocusOut = true;
            const walk: Walk = { root, folder: root, back: [] };
            let suspended = false;

            list.onDidAccept(async () => {
                const item = list.selectedItems[0];
                if (!item) { return; }
                if (item.isUse) {
                    // Resolve first: dispose() fires onDidHide synchronously, which settles `undefined`.
                    resolve(walk.folder);
                    list.dispose();
                } else if (item.isNew) {
                    // The input box hides the list (onDidHide); that is a pause, not a cancel.
                    suspended = true;
                    try {
                        await this.createFolder(list, walk);
                    } finally {
                        suspended = false;
                        list.show();
                    }
                } else if (this.move(walk, item)) {
                    await this.render(list, walk);
                }
            });
            list.onDidHide(() => {
                if (suspended) { return; }
                list.dispose();
                resolve(undefined);
            });

            void this.render(list, walk).then(() => list.show());
        });
    }

    /**
     * Fills the list with the actions and the folders of the current folder.
     *
     * @param list - The open list.
     * @param walk - Where the walk stands.
     * @example
     * await this.render(list, walk);
     */
    private async render(list: vscode.QuickPick<FolderItem>, walk: Walk): Promise<void> {
        list.busy = true;
        list.title = vscode.l10n.t('Destination / {0}', FolderBrowser.breadcrumb(walk.root, walk.folder));
        const items: FolderItem[] = [
            { label: `$(check) ${vscode.l10n.t('Use this folder')}`, isUse: true },
            { label: `$(new-folder) ＋ ${vscode.l10n.t('New folder here')}`, isNew: true },
        ];
        if (walk.back.length > 0) {
            items.push({ label: '$(arrow-left)  ..', isBack: true });
        }
        try {
            // ponytail: recorded E-1 exception — vault AND workspace navigation (listing only, never artifact
            // content); upgrade path for the vault side: `artifact.tree`.
            const folders = FolderBrowser.subfolders(await this.files.readDirectory(walk.folder));
            folders.sort(([a], [b]) => a.localeCompare(b));
            for (const [name] of folders) {
                items.push({ label: `$(folder) ${name}`, uri: vscode.Uri.joinPath(walk.folder, name) });
            }
        } catch { /* folder unreadable — show no subfolders */ }
        list.items = items;
        list.busy = false;
    }

    /**
     * Goes back, or into the picked folder.
     *
     * @param walk - Where the walk stands; changed in place.
     * @param item - The picked row.
     * @returns `true` when the folder changed.
     * @example
     * this.move(walk, { label: '..', isBack: true });
     */
    private move(walk: Walk, item: FolderItem): boolean {
        if (item.isBack) {
            const parent = walk.back.pop();
            walk.folder = parent ?? walk.folder;
            return parent !== undefined;
        }
        if (!item.uri || !FolderBrowser.isWithinRoot(walk.root, item.uri)) { return false; }
        walk.back.push(walk.folder);
        walk.folder = item.uri;
        return true;
    }

    /**
     * Asks for a name and goes into the new folder; every early return stays where it was.
     *
     * @param list - The open list.
     * @param walk - Where the walk stands.
     * @example
     * await this.createFolder(list, walk);
     */
    private async createFolder(list: vscode.QuickPick<FolderItem>, walk: Walk): Promise<void> {
        const name = await this.input.ask({
            prompt: vscode.l10n.t('New folder name'),
            ignoreFocusOut: true,
            validate: text => {
                const verdict = FolderBrowser.checkName(text);
                return verdict.ok ? undefined : verdict.reason;
            },
        });
        // The prompt may hand back text its validator never saw: check again, then contain.
        if (!name || !FolderBrowser.checkName(name).ok) { return; }
        const created = vscode.Uri.joinPath(walk.folder, name);
        if (!FolderBrowser.isWithinRoot(walk.root, created)) { return; }
        try {
            // ponytail: recorded E-1 exception — creates an empty folder (name checked above, contained;
            // lexical, U-3); no engine op creates folders.
            await this.files.createDirectory(created);
            walk.back.push(walk.folder);
            walk.folder = created;
            await this.render(list, walk);
        } catch { /* createDirectory failed — stay put */ }
    }
}
