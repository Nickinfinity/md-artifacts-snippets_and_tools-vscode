import * as vscode from 'vscode';
import { getDelivery, type DeliveryParts } from '../../../app/bridge.js';
import { insertTarget, VariablesSnapshot, writesWholeFile } from '../../../app/bridge.services.js';
import type { BlockRef, InvocationSurface } from '../../../types/delivery.types.js';
import type { PreviewModeController } from '../../../services/preview-mode.service.js';
import { isIndexArtifact } from './navigator.helpers.js';
import type { ParsedArtifactFile } from '../../../types/parsed-artifact.types.js';
import type { BatchGate } from './preview.batch.js';
import { out } from './shared.js';
import type { WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';

/** Callback bag for {@link PreviewActions}; state stays on the controller. */
export interface PreviewActionsCallbacks {
    rootFs: string;
    targetEditor: vscode.TextEditor | undefined;
    invocationSurface: InvocationSurface;
    destUri?: vscode.Uri;
    batch: BatchGate;
    getCurrentArtifact: () => ParsedArtifactFile | undefined;
    setCurrentArtifact: (a: ParsedArtifactFile) => void;
    getBlockRef: () => BlockRef;
    getModeController: () => PreviewModeController | undefined;
    setCache: (uri: vscode.Uri, parsed: ParsedArtifactFile) => void;
    post: (msg: WebviewMessage) => void;
    /** Ends the preview session (the controller's `dispose`). */
    dispose: () => void;
    closePicker: () => void;
}

/**
 * The preview's user actions: Insert, Copy, Create File.
 *
 * @example
 * new PreviewActions(bag).handleCopy({ code: 'x', vars: {} });
 */
export class PreviewActions {
    /**
     * @param cb       - Callback bag onto the owning controller's state.
     * @param delivery - Gives the classes that render and deliver, at each action.
     *
     * @example
     * new PreviewActions(bag);
     */
    constructor(private readonly cb: PreviewActionsCallbacks, private readonly delivery: () => DeliveryParts = getDelivery) {}

    /** In-flight guard: the render is awaited before the preview is disposed, so a double-click would deliver twice. */
    private inserting = false;

    /**
     * Insert: render through the engine, then deliver to editor or terminal. An engine error keeps the preview open.
     *
     * @param msg - `{ code, vars }` posted by the webview's Insert button.
     * @returns Resolves once delivered or refused.
     * @example await this.handleInsert({ code: 'echo <VK-a>', vars: { 'VK-a': '1' } });
     */
    async handleInsert(msg: Record<string, unknown>): Promise<void> {
        const artifact = this.cb.getCurrentArtifact();
        if (!artifact) { return; }
        const type = artifact.frontmatter.artifactType;

        // Index guard (F7): a hovered index still renders Create File — only an armed run may write it.
        if (isIndexArtifact(artifact.frontmatter) && !this.cb.batch.isArmed) {
            void vscode.window.showInformationMessage(vscode.l10n.t('This is a template index — press Enter in the picker to run it.')); return;
        }
        // Templates/agent configs write a whole file instead of inserting at the
        // cursor; `writesWholeFile` is the single source shared with the label.
        if (writesWholeFile(type)) {
            void this.handleCreateFile(msg, artifact);
            return;
        }

        if (this.inserting) { return; }
        this.inserting = true;
        try {
            // 🔒 The one place that picks the terminal: its action does not check the type again.
            const action = insertTarget(type, this.cb.invocationSurface) === 'terminal' ? 'terminal' : 'insert';
            await this.deliver(action, msg, artifact, () => { this.cb.dispose(); this.cb.closePicker(); });
        } finally {
            this.inserting = false;
        }
    }

    /**
     * Copies the engine-rendered output to the clipboard — every artifact type (T2: the
     * button is universal). Same render path as Insert, so the two cannot disagree.
     * Not escape-refused: a clipboard write is not a terminal send (W4-d).
     *
     * @param msg - `{ code, vars }` posted by the webview's Copy button.
     * @returns Resolves once copied, or after an engine error was shown.
     * @example await this.handleCopy({ code: 'ping <VK-host>', vars: { 'VK-host': 'db' } });
     */
    async handleCopy(msg: Record<string, unknown>): Promise<void> {
        const artifact = this.cb.getCurrentArtifact();
        if (artifact) { await this.deliver('copy', msg, artifact); }
    }

    /**
     * Renders what the preview shows and hands it to one action.
     *
     * @param action   - What happens to the text.
     * @param msg      - The webview's message.
     * @param artifact - Previewed artifact.
     * @param rendered - Runs after a successful render, before the delivery.
     * @returns Resolves once delivered, refused or told.
     * @example await this.deliver('copy', msg, artifact);
     */
    private async deliver(action: 'insert' | 'terminal' | 'copy', msg: Record<string, unknown>, artifact: ParsedArtifactFile, rendered?: () => void): Promise<void> {
        const { ref } = artifact;
        if (!ref) { out.appendLine(`[render] no engine meta for ${artifact.filePath}`); return; }
        const parts = this.delivery();
        await parts.flow.run({
            path: ref.path, code: this.resolveInsertCode(msg, artifact), block: this.cb.getBlockRef(),
            values: new VariablesSnapshot(msg.vars).typed(),
            target: { type: artifact.frontmatter.artifactType, editor: this.cb.targetEditor },
        }, parts[action], rendered);
    }

    /** Routes to the Create File flow (D12); armed (batch step) pins `destDir`, skips
     *  the tab-open (D7), and settles the gate instead of closing the panel/picker. */
    private async handleCreateFile(msg: Record<string, unknown>, artifact: ParsedArtifactFile): Promise<void> {
        const { batch } = this.cb;
        const values = new VariablesSnapshot(msg.vars).withDefaults(artifact.vars);
        const result = await this.delivery().createFile.run({
            note: artifact, code: this.resolveInsertCode(msg, artifact), values, destDir: batch.destDir,
            destUri: this.cb.destUri, openAfterWrite: !batch.isArmed, block: this.cb.getBlockRef(),
        });
        if (batch.isArmed) {
            // A failed step must not abort the run, so `cancelled` and `error` both count as skipped.
            batch.settle(result.kind === 'written' ? { kind: 'written', vars: values, filePath: result.filePath } : { kind: 'skipped' });
            return;
        }
        if (result.kind === 'written') { this.cb.dispose(); this.cb.closePicker(); }
    }

    /**
     * Canonical code source for Insert and Copy: `msg.code` from the webview (staged edits), else `artifact.code`.
     *
     * @param msg      - Webview message.
     * @param artifact - Previewed artifact.
     * @returns The code to render.
     * @example this.resolveInsertCode({ code: 'x' }, artifact); // 'x'
     */
    private resolveInsertCode(msg: Record<string, unknown>, artifact: ParsedArtifactFile): string {
        return typeof msg.code === 'string' ? msg.code : artifact.code;
    }
}
