import type * as vscode from 'vscode';

/**
 * Shows a written file in an editor.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * await documents.open(vscode.Uri.file('/w/a.ts'));
 */
export interface DocumentOpener {
    /**
     * Opens the file and shows it.
     *
     * @param uri - The file.
     * @returns Resolves once it is shown.
     * @example
     * await documents.open(uri);
     */
    open(uri: vscode.Uri): Promise<void>;
}

/**
 * `DocumentOpener` over VS Code.
 *
 * Pattern: Adapter
 *
 * @example
 * const documents: DocumentOpener = new VsDocumentOpener(vscode.workspace, vscode.window);
 */
export class VsDocumentOpener implements DocumentOpener {
    /**
     * @param workspace - The part of `vscode.workspace` it calls.
     * @param window - The part of `vscode.window` it calls.
     * @example
     * new VsDocumentOpener(vscode.workspace, vscode.window);
     */
    constructor(
        private readonly workspace: Pick<typeof vscode.workspace, 'openTextDocument'>,
        private readonly window: Pick<typeof vscode.window, 'showTextDocument'>,
    ) {}

    /** @inheritdoc */
    async open(uri: vscode.Uri): Promise<void> {
        await this.window.showTextDocument(await this.workspace.openTextDocument(uri));
    }
}
