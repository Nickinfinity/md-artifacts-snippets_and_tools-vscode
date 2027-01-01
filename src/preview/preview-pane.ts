import type { MessageRouter, WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';
import type * as vscode from 'vscode';
import type { MultiBlockPreview } from './multi-block-preview-view.js';
import type { Preview } from './preview-view.js';

/** What a preview can show. */
export type PreviewState =
	| { readonly kind: 'empty' }
	| ({ readonly kind: 'single' } & Preview)
	| ({ readonly kind: 'multi' } & MultiBlockPreview);

/**
 * The place where a preview is shown.
 *
 * Pattern: Bridge (implementor)
 *
 * @example
 * await pane.reveal();
 * pane.show({ kind: 'single', artifact });
 */
export interface PreviewPane {
	/**
	 * Brings the pane on screen.
	 *
	 * @returns Resolves once it can show a page.
	 * @throws When the pane does not come.
	 * @example
	 * await pane.reveal();
	 */
	reveal(): Promise<void>;
	/**
	 * Shows a page. What still waits for the page before is dropped.
	 *
	 * @param state - What to show.
	 * @example
	 * pane.show({ kind: 'empty' });
	 */
	show(state: PreviewState): void;
	/**
	 * Sends to the page; waits while the pane is hidden.
	 *
	 * @param message - The message.
	 * @example
	 * pane.post({ command: 'measurePane' });
	 */
	post(message: WebviewMessage): void;
	/**
	 * Drops what waits.
	 *
	 * @example
	 * pane.clear();
	 */
	clear(): void;
	/**
	 * Sends the messages of the page to a router, in place of the last one.
	 *
	 * @param router - Gets every message that is not the pane's own.
	 * @returns Stops it, unless another router took its place.
	 * @example
	 * const listening = pane.listen(router);
	 */
	listen(router: Pick<MessageRouter, 'route'>): vscode.Disposable;
	/**
	 * Ends the preview: the pane shows its own page again.
	 *
	 * @example
	 * pane.end();
	 */
	end(): void;
}
