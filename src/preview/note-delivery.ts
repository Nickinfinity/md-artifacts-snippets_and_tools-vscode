import type { WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';

/**
 * Delivers the note on screen.
 *
 * Pattern: Strategy (port)
 *
 * @example
 * await delivery.copy(message);
 */
export interface NoteDelivery {
	/**
	 * What the first button does: insert, send to the terminal, or create a file.
	 *
	 * @param message - The message of the page; its `code` and `vars` are untrusted.
	 * @param close - Ends the preview and the list, once there is something to deliver.
	 * @returns Resolves once it is delivered, or the user knows why not.
	 * @example
	 * await delivery.insert(message, () => { controller.end(); });
	 */
	insert(message: WebviewMessage, close: () => void): Promise<void>;
	/**
	 * Copies the note. The preview stays open.
	 *
	 * @param message - The message of the page; its `code` and `vars` are untrusted.
	 * @returns Resolves once it is copied, or the user knows why not.
	 * @example
	 * await delivery.copy(message);
	 */
	copy(message: WebviewMessage): Promise<void>;
}
