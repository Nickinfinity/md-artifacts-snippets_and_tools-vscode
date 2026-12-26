import * as vscode from 'vscode';
import type { ChoicePrompt } from '../ports/choice-prompt.js';
import type { DestCandidate } from '../types/multi-index.types.js';
import type { FolderBrowser } from './folder-browser.js';

/** The workspace lookups; read at each call, because the folders change while the window lives. */
export type WorkspaceFolders = Pick<typeof vscode.workspace, 'workspaceFolders' | 'getWorkspaceFolder'>;

/**
 * One row of the destination choice: a candidate folder, or *Browse…* (no `relPath`).
 *
 * Pattern: DTO
 *
 * @example
 * const row: DestinationItem = { label: '$(folder) src', relPath: 'src' };
 */
interface DestinationItem extends vscode.QuickPickItem {
    readonly relPath?: string;
}

/**
 * Where to write: the clicked place, or candidate folders and then the browser; and the
 * workspace folder of a place.
 *
 * Pattern: Facade
 *
 * @example
 * const destinations = new DestinationPicker(browser, new VsChoicePrompt(vscode.window), vscode.workspace);
 */
export class DestinationPicker {
    /**
     * @param browser - Walks folders.
     * @param choices - Asks for one of the candidates.
     * @param workspace - The part of `vscode.workspace` it reads.
     * @example
     * new DestinationPicker(browser, choices, vscode.workspace);
     */
    constructor(
        private readonly browser: Pick<FolderBrowser, 'browse' | 'folderOf'>,
        private readonly choices: ChoicePrompt,
        private readonly workspace: WorkspaceFolders,
    ) {}

    /**
     * The folder of the clicked place; without one, the user browses the first workspace folder.
     *
     * @param uri - The clicked place, or `undefined` from the command palette.
     * @returns The folder, or `undefined` with no workspace open or when dismissed.
     * @example
     * const folder = await destinations.resolve(clickedUri);
     */
    async resolve(uri: vscode.Uri | undefined): Promise<vscode.Uri | undefined> {
        const clicked = uri && await this.browser.folderOf(uri);
        if (clicked) { return clicked; }
        const root = this.workspace.workspaceFolders?.[0]?.uri;
        return root && this.browser.browse(root);
    }

    /**
     * Asks where one step of a template index goes. The first candidate is the default row;
     * *Browse…* walks the whole workspace folder.
     *
     * @param args - The workspace folder, the ordered candidates and the file being placed.
     * @returns The folder, or `undefined` when dismissed.
     * @example
     * await destinations.choose({ workspaceRoot, candidates, targetName: 'Button.tsx' });
     */
    async choose({ workspaceRoot, candidates, targetName }: {
        readonly workspaceRoot: vscode.Uri;
        readonly candidates: readonly DestCandidate[];
        readonly targetName: string;
    }): Promise<vscode.Uri | undefined> {
        const items: DestinationItem[] = [
            ...candidates.map(c => ({ label: `$(folder) ${c.label}`, detail: c.detail, relPath: c.relPath })),
            { label: `$(folder-opened) ${vscode.l10n.t('Browse…')}` },
        ];
        const picked = await this.choices.ask(items, {
            title: vscode.l10n.t('Destination for {0}', targetName),
            ignoreFocusOut: true,
        });
        if (!picked) { return undefined; }
        return picked.relPath === undefined
            ? this.browser.browse(workspaceRoot)
            : vscode.Uri.joinPath(workspaceRoot, picked.relPath);
    }

    /**
     * @param uri - A place.
     * @returns The workspace folder that holds it, or `undefined`.
     * @example
     * destinations.workspaceOf(folder)?.fsPath;
     */
    workspaceOf(uri: vscode.Uri): vscode.Uri | undefined {
        return this.workspace.getWorkspaceFolder(uri)?.uri;
    }
}
