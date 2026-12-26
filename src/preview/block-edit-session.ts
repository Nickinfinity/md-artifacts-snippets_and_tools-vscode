import type { LanguageCatalog, LogSink } from 'md-artifacts-client-lib-ts/core';
import type * as vscode from 'vscode';
import type { ScratchEditor } from '../shared/scratch-editor.js';
import type { BlockRef } from '../types/delivery.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';

/**
 * What the session asks and tells the preview.
 *
 * Pattern: Mediator (colleague port)
 *
 * @example
 * const preview: BlockEditPreview = { getCurrentArtifact, getViewColumn: () => undefined, onCodeStaged };
 */
export interface BlockEditPreview {
    readonly getCurrentArtifact: () => ParsedArtifactFile | undefined;
    /** Column the temp file opens in; `undefined` opens beside. */
    readonly getViewColumn: () => vscode.ViewColumn | undefined;
    /** Takes the saved text; the preview stages it. */
    readonly onCodeStaged: (code: string) => void;
}

/**
 * One block open in a scratch editor. A save stages the text; nothing here writes to the vault.
 *
 * Pattern: Mediator
 *
 * @example
 * const session = new BlockEditSession(editor, catalog, log, preview);
 */
export class BlockEditSession {
    /** Folder of the temp files under the extension storage; swept at start-up. */
    static readonly SCRATCH_SUBDIR = 'blockEdit';

    /**
     * @param editor - Opens the temp file, reports saves and removes it.
     * @param catalog - Editor language of a fence.
     * @param log - Takes the lines of a session.
     * @param preview - The preview.
     * @example
     * new BlockEditSession(editor, catalog, log, preview);
     */
    constructor(
        private readonly editor: ScratchEditor,
        private readonly catalog: LanguageCatalog,
        private readonly log: LogSink,
        private readonly preview: BlockEditPreview,
    ) {}

    /**
     * Opens the block in a temp file, replacing any running session.
     *
     * @param artifact - The note, or block-adapted note, that owns the code.
     * @param blockRef - The fence the code belongs to.
     * @param code - Text the file starts with.
     * @param language - Fence or frontmatter language.
     * @returns Resolves once the editor is open, or the name is refused.
     * @example
     * await session.start(artifact, { kind: 'single' }, artifact.code, 'ts');
     */
    async start(artifact: ParsedArtifactFile, blockRef: BlockRef, code: string, language: string | undefined): Promise<void> {
        const raw = artifact.frontmatter.title || artifact.fileName;
        // The scratch files refuse an empty name; the default is this caller's.
        const base = raw.trim().length > 0 ? raw : 'block';
        let langId = '';
        const doc = await this.editor.open({
            subdir: BlockEditSession.SCRATCH_SUBDIR,
            baseName: base,
            content: code,
            language: known => { langId = this.catalog.resolve([language], known); return langId; },
            viewColumn: this.preview.getViewColumn,
            onSaved: saved => { this.stage(saved); },
        });
        if (!doc) { this.log.write(`[blockEdit] rejected scratch name for "${base}" — not opening`); return; }
        this.log.write(`[blockEdit] start → ${base}.${this.catalog.extension(langId)} (lang=${langId}, ref=${blockRef.kind})`);
    }

    /**
     * Stops the reports and deletes the temp file. Safe to call again.
     *
     * @returns Resolves once the file is removed.
     * @example
     * await session.teardown();
     */
    teardown(): Promise<void> {
        return this.editor.dispose();
    }

    /**
     * Hands saved text to the preview as a staged edit.
     *
     * @param code - Text of the temp file.
     * @returns Nothing.
     * @example
     * this.stage('echo hi');
     */
    private stage(code: string): void {
        if (!this.preview.getCurrentArtifact()) { return; }
        this.preview.onCodeStaged(code);
        this.log.write('[blockEdit] save: staged into the preview (not written to disk)');
    }
}
