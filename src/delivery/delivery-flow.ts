import { EngineRequestError, type ErrorReporter } from 'md-artifacts-client-lib-ts/core';
import type { RenderGateway } from 'md-artifacts-client-lib-ts/features/rendering';
import type { MessageCatalog, Notifier } from 'md-artifacts-client-lib-ts/vscode';
import type { BlockRef } from '../types/delivery.types.js';
import type { BlockLocator } from './block-locator.js';
import type { DeliveryAction, DeliveryTarget } from './delivery-action.js';

/**
 * What one delivery renders, and for whom.
 *
 * Pattern: DTO
 *
 * @example
 * const request: DeliveryRequest = { path: 'Snippets/a.md', code: 'ls', block: { kind: 'single' }, values: {}, target };
 */
export interface DeliveryRequest {
    /** Vault-relative path of the note. */
    readonly path: string;
    /** The code of the preview, staged edits included. */
    readonly code: string;
    readonly block: BlockRef;
    /** The typed values, already cleaned (`VariablesSnapshot.typed`). */
    readonly values: Readonly<Record<string, string>>;
    readonly target: DeliveryTarget;
}

/**
 * Renders a block through the engine, shows the warnings and hands the text to a delivery.
 *
 * Pattern: Strategy (context)
 *
 * @example
 * const flow = new DeliveryFlow(rendering, locator, catalog, notifier, errors);
 */
export class DeliveryFlow {
    /**
     * @param rendering - Renders.
     * @param blocks - Finds the block of a note with several.
     * @param catalog - Gives the texts of the warnings.
     * @param notifier - Shows them.
     * @param errors - Shows an engine error.
     * @example
     * new DeliveryFlow(rendering, new BlockLocator(client.artifacts), catalog, notifier, errors);
     */
    constructor(
        private readonly rendering: RenderGateway,
        private readonly blocks: BlockLocator,
        private readonly catalog: MessageCatalog,
        private readonly notifier: Notifier,
        private readonly errors: ErrorReporter,
    ) {}

    /**
     * Render, then warnings, then `rendered`, then the delivery. A failed render ends after its message.
     *
     * @param request - What to render.
     * @param action - What happens to the text.
     * @param rendered - Runs once, after a successful render and before the delivery.
     * @returns Resolves once the delivery ended, or the error was reported.
     * @example
     * await flow.run(request, new InsertAtCursor(notifier), () => preview.dispose());
     */
    async run(request: DeliveryRequest, action: DeliveryAction, rendered?: () => void): Promise<void> {
        const result = await this.render(request);
        if (!result) { return; }
        if (result.warnings.length > 0) {
            // Not awaited: the message may stay open.
            void this.notifier.warning(result.warnings.map(warning => this.catalog.warning(warning)).join('\n'));
        }
        rendered?.();
        await action.deliver(result, request.target);
    }

    /**
     * The render, with the block's index when the reference names a heading.
     *
     * @param request - What to render.
     * @returns The result; `undefined` after an engine error was reported.
     * @throws What is no engine error.
     * @example
     * const result = await this.render(request);
     */
    private async render({ path, code, block: ref, values }: DeliveryRequest) {
        try {
            const block = ref.kind === 'multi' ? (await this.blocks.find(path, ref)).index : undefined;
            return await this.rendering.note(path, { code, values, block });
        } catch (e) {
            if (!(e instanceof EngineRequestError)) { throw e; }
            this.errors.report(e);
            return undefined;
        }
    }
}
