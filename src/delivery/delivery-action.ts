import type { RenderResult } from 'md-artifacts-client-lib-ts/features/rendering';
import type * as vscode from 'vscode';
import type { ArtifactType } from '../types/parsed-artifact.types.js';

/**
 * What a delivery needs to know besides the text.
 *
 * Pattern: DTO
 *
 * @example
 * const target: DeliveryTarget = { type: 'Snippet', editor: vscode.window.activeTextEditor };
 */
export interface DeliveryTarget {
    /** The type of the rendered note. */
    readonly type: ArtifactType;
    /** The editor that was active when the picker opened. */
    readonly editor: vscode.TextEditor | undefined;
}

/**
 * What happens to a rendered text.
 *
 * Pattern: Strategy
 *
 * @example
 * const action: DeliveryAction = new InsertAtCursor(notifier);
 */
export interface DeliveryAction {
    /**
     * Delivers the text, or tells the user why not.
     *
     * @param result - The rendered text with its flags.
     * @param target - The type of the note, and the editor.
     * @returns Resolves once delivered or refused.
     * @example
     * await action.deliver(result, { type: 'Snippet', editor });
     */
    deliver(result: RenderResult, target: DeliveryTarget): Promise<void>;
}
