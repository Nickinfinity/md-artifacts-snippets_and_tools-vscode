import type { MessageHandler, WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';

/**
 * One command of a page, made of a function.
 *
 * Pattern: Adapter
 *
 * @example
 * new WebviewAction('cancel', () => { this.end(); });
 */
export class WebviewAction<M extends WebviewMessage = WebviewMessage> implements MessageHandler<M> {
	/**
	 * @param command - The `command` of the message.
	 * @param run - Does the work.
	 * @param guard - Says whether the message has the shape that `run` reads; without it every message has.
	 * @example
	 * new WebviewAction('createType', m => this.create(m.type), (m): m is TypeMessage => typeof m['type'] === 'string');
	 */
	constructor(
		readonly command: string,
		private readonly run: (message: M) => void | Promise<void>,
		private readonly guard?: (message: WebviewMessage) => message is M,
	) {}

	/** @inheritdoc */
	accepts(message: WebviewMessage): message is M { return this.guard?.(message) ?? true; }

	/** @inheritdoc */
	handle(message: M): void | Promise<void> { return this.run(message); }
}
