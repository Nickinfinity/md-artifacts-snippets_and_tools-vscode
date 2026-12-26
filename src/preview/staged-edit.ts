import type { LogSink } from 'md-artifacts-client-lib-ts/core';
import type { ConfirmPrompt } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { BlockRef } from '../types/delivery.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { BlockEditSession } from './block-edit-session.js';
import type { BlockWriter } from './block-writer.js';

/**
 * The preview that owns the staged code.
 *
 * Pattern: Memento (originator port)
 *
 * @example
 * const preview: StagedPreview = { getCurrentArtifact, getBlockRef, setCache, setCurrentArtifact, postMessage };
 */
export interface StagedPreview {
    readonly getCurrentArtifact: () => ParsedArtifactFile | undefined;
    /** Which fence in the source `.md` the preview's code belongs to. */
    readonly getBlockRef: () => BlockRef;
    readonly setCache: (uri: vscode.Uri, parsed: ParsedArtifactFile) => void;
    readonly setCurrentArtifact: (artifact: ParsedArtifactFile) => void;
    readonly postMessage: (msg: { command: string; [key: string]: unknown }) => void;
}

/**
 * Code edited but not written yet: the expanded editor and the code area both stage, only
 * Overwrite writes, behind a question.
 *
 * Pattern: Memento
 *
 * @example
 * const staged = new StagedEdit(preview, session, writer, confirm, log);
 */
export class StagedEdit {
    /** Latest staged code from the expanded editor, if any. */
    private stagedCode: string | undefined;

    /**
     * @param preview - The preview's state and page.
     * @param session - Opens the block in the full editor.
     * @param writer - Writes the block.
     * @param confirm - Asks before the write.
     * @param log - Takes the line of a write.
     * @example
     * new StagedEdit(preview, session, writer, confirm, log);
     */
    constructor(
        private readonly preview: StagedPreview,
        private readonly session: Pick<BlockEditSession, 'start'>,
        private readonly writer: BlockWriter,
        private readonly confirm: ConfirmPrompt,
        private readonly log: LogSink,
    ) {}

    /**
     * Drops any staged code; a new preview starts clean.
     *
     * @returns Nothing.
     * @example
     * staged.reset();
     */
    reset(): void { this.stagedCode = undefined; }

    /**
     * Opens the previewed block in the full editor; its saves come back as staged edits.
     *
     * @returns Resolves once the editor is opened.
     * @example
     * await staged.handleEditBlock();
     */
    async handleEditBlock(): Promise<void> {
        const artifact = this.preview.getCurrentArtifact();
        if (!artifact) { return; }
        await this.session.start(
            artifact,
            this.preview.getBlockRef(),
            this.stagedCode ?? artifact.code,
            artifact.frontmatter.language,
        );
    }

    /**
     * Records a staged edit and shows it in the pane.
     *
     * @param code - The new block text.
     * @returns Nothing.
     * @example
     * staged.stageCode('echo hi');
     */
    stageCode(code: string): void {
        this.stagedCode = code;
        this.preview.postMessage({ command: 'codeStaged', code });
    }

    /**
     * Makes the edit permanent once the user agrees.
     *
     * @param msg - Webview message carrying the current `code`.
     * @returns Resolves once written or declined.
     * @example
     * await staged.handleOverwrite({ code: 'echo hi' });
     */
    async handleOverwrite(msg: Record<string, unknown>): Promise<void> {
        const artifact = this.preview.getCurrentArtifact();
        if (!artifact) { return; }
        const code = typeof msg.code === 'string' ? msg.code : this.stagedCode;
        if (typeof code !== 'string') { return; }

        const name = artifact.relativePath || artifact.fileName;
        const ok = await this.confirm.ask({
            message: vscode.l10n.t('Overwrite "{0}" with these changes?', name),
            detail:  vscode.l10n.t('The edited block replaces what is currently in the .md file.'),
            action:  vscode.l10n.t('Overwrite'),
        });
        if (!ok) { return; }

        const sourceUri = vscode.Uri.file(artifact.filePath);
        const blockRef = this.preview.getBlockRef();
        const done = await this.writer.write({
            artifact, blockRef, code,
            reload: () => this.reload(sourceUri, artifact, blockRef),
        });
        if (!done) { return; } // the writer already told the user, or logged why not
        this.preview.setCache(sourceUri, done.file);
        this.preview.setCurrentArtifact(done.current);
        this.stagedCode = undefined;
        this.preview.postMessage({ command: 'overwriteDone' });
        this.log.write(`[pane] overwrite → ${artifact.fileName}`);
    }

    /**
     * Conflict "Reload": takes the file on disk and drops the stale staged edit.
     *
     * @param uri - The note's place.
     * @param artifact - The note that was on screen.
     * @param blockRef - The block it showed.
     * @returns Resolves once the pane has the fresh note; nothing changes when the block is gone.
     * @example
     * await this.reload(uri, artifact, blockRef);
     */
    private async reload(uri: vscode.Uri, artifact: ParsedArtifactFile, blockRef: BlockRef): Promise<void> {
        const rel = artifact.ref?.path;
        const fresh = rel === undefined ? undefined : await this.writer.reread(rel, blockRef);
        if (!fresh) { return; }
        this.preview.setCache(uri, fresh.file);
        this.preview.setCurrentArtifact(fresh.current);
        this.stagedCode = undefined;
        this.preview.postMessage({ command: 'fileUpdated', artifact: fresh.current });
    }
}
