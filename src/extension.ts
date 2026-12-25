import type * as vscode from 'vscode';
import { SnippetsApp } from './app/snippets-app.js';

/**
 * Called by VS Code when the extension is first activated.
 *
 * @param context - Extension context provided by VS Code.
 * @returns Resolves once the vault is known and the menus reflect it.
 * @example
 * await activate(context);
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const app = new SnippetsApp(context);
	context.subscriptions.push(app);
	await app.activate();
}

export function deactivate() {}
