import * as vscode from 'vscode';
import type { LanguageCatalog } from 'md-artifacts-client-lib-ts/core';
import type { ScratchFiles } from './scratch-files.js';

/**
 * What to edit, and where the two block editors differ.
 *
 * DTO
 *
 * @example
 * const request: ScratchEditRequest = {
 *     subdir: 'blockEdit', baseName: 'block', content: 'x', language: () => 'css',
 *     viewColumn: () => undefined, onSaved: code => stage(code),
 * };
 */
interface ScratchEditRequest {
    /** Scratch folder under storage. */
    readonly subdir: string;
    /** Raw name with the caller's fallback applied; an unusable one is refused. */
    readonly baseName: string;
    /** Text the file starts with. */
    readonly content: string;
    /** Picks the `languageId` from the ids the host knows. */
    readonly language: (known: readonly string[]) => string;
    /** Column to open in, read when the file is ready; `undefined` opens beside. */
    readonly viewColumn: () => vscode.ViewColumn | undefined;
    /** Told on every save. `fence` is set only when the user changed the tab's language. */
    readonly onSaved: (code: string, fence?: string) => void;
}

/**
 * Edits one text in a real temporary file: opens it beside, reports each save and removes it.
 * One session at a time.
 *
 * Pattern: Facade
 *
 * @example
 * const editor = new ScratchEditor(files, catalog, vscode.window, vscode.workspace, vscode.languages);
 */
export class ScratchEditor {
    private subs: vscode.Disposable[] = [];
    private temp: vscode.Uri | undefined;

    /**
     * @param files - Makes and removes the temporary file.
     * @param catalog - Extension and fence of a language.
     * @param window - Shows the file.
     * @param workspace - Opens the file and tells of saves.
     * @param languages - Knows and sets editor languages.
     * @example
     * new ScratchEditor(files, catalog, vscode.window, vscode.workspace, vscode.languages);
     */
    constructor(
        private readonly files: ScratchFiles,
        private readonly catalog: LanguageCatalog,
        private readonly window: Pick<typeof vscode.window, 'showTextDocument'>,
        private readonly workspace: Pick<typeof vscode.workspace, 'openTextDocument' | 'onDidSaveTextDocument'>,
        private readonly languages: Pick<typeof vscode.languages, 'getLanguages' | 'setTextDocumentLanguage'>,
    ) {}

    /**
     * Ends the running session, then opens a new one.
     *
     * @param request - Text, name, language and callbacks.
     * @returns The open document, or `undefined` when the name is refused.
     * @example
     * await editor.open(request);
     */
    async open(request: ScratchEditRequest): Promise<vscode.TextDocument | undefined> {
        await this.dispose();
        const known = await this.languages.getLanguages();
        const langId = request.language(known);
        const file = await this.files.create({
            subdir: request.subdir,
            baseName: request.baseName,
            ext: this.catalog.extension(langId),
            content: request.content,
        });
        if (!file) { return undefined; }
        // Before the open: if that throws, `dispose` still finds the file.
        this.temp = file;

        let doc = await this.workspace.openTextDocument(file);
        if (known.includes(langId)) {
            // The returned document is the one with the new language.
            doc = await this.languages.setTextDocumentLanguage(doc, langId);
        }
        // Compared with what was opened, or bash → shellscript and '' → plaintext
        // would rewrite a block's fence on every save.
        const openedLangId = doc.languageId;
        await this.window.showTextDocument(doc, {
            viewColumn: request.viewColumn() ?? vscode.ViewColumn.Beside,
            preview: false,
        });

        // Disposed while the tab was opening: a save now belongs to no preview.
        if (this.temp !== file) { return doc; }

        const key = file.toString();
        this.subs.push(this.workspace.onDidSaveTextDocument(saved => {
            if (saved.uri.toString() !== key) { return; }
            const changed = saved.languageId !== openedLangId;
            request.onSaved(saved.getText(), changed ? this.catalog.toFence(saved.languageId) : undefined);
        }));
        return doc;
    }

    /**
     * Stops the reports, then removes the file. Safe to call again.
     *
     * @returns Resolves once the file is removed.
     * @example
     * await editor.dispose();
     */
    async dispose(): Promise<void> {
        this.subs.forEach(sub => sub.dispose());
        this.subs = [];
        const temp = this.temp;
        this.temp = undefined;
        if (temp) { await this.files.remove(temp); }
    }
}
