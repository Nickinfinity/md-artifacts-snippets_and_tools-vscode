import type { RenderResult } from 'md-artifacts-client-lib-ts/features/rendering';
import type { Notifier } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { Clipboard } from '../ports/clipboard.js';
import type { DeliveryAction } from './delivery-action.js';

/**
 * Writes the text to the clipboard. Not escape-refused: that is no terminal send.
 *
 * Pattern: Strategy (concrete)
 *
 * @example
 * await flow.run(request, new CopyToClipboard(clipboard, notifier));
 */
export class CopyToClipboard implements DeliveryAction {
    /**
     * @param clipboard - Takes the text.
     * @param notifier - Says that it was copied.
     * @example
     * new CopyToClipboard(new VsClipboard(vscode.env), notifier);
     */
    constructor(private readonly clipboard: Clipboard, private readonly notifier: Notifier) {}

    /** @inheritdoc */
    async deliver({ text }: RenderResult): Promise<void> {
        // Awaited: a remote host can reject the write, and the notice must not claim success then.
        await this.clipboard.write(text);
        void this.notifier.info(vscode.l10n.t('MD Artifacts: Copied to clipboard.'));
    }
}
