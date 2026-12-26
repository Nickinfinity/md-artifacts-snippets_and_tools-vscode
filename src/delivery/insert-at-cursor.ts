import type { RenderResult } from 'md-artifacts-client-lib-ts/features/rendering';
import type { Notifier } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { DeliveryAction, DeliveryTarget } from './delivery-action.js';

/**
 * Writes the text at the cursor. Without an editor it says so; there is no clipboard fallback,
 * because Copy is its own button.
 *
 * Pattern: Strategy (concrete)
 *
 * @example
 * await flow.run(request, new InsertAtCursor(notifier));
 */
export class InsertAtCursor implements DeliveryAction {
    /**
     * @param notifier - Says that there is no editor.
     * @example
     * new InsertAtCursor(notifier);
     */
    constructor(private readonly notifier: Notifier) {}

    /** @inheritdoc */
    async deliver({ text }: RenderResult, { editor }: DeliveryTarget): Promise<void> {
        if (editor) {
            await editor.edit(edit => edit.insert(editor.selection.active, text));
            return;
        }
        // Not awaited: the message may stay open.
        void this.notifier.warning(vscode.l10n.t('MD Artifacts: No editor open to insert into. Use Copy instead.'));
    }
}
