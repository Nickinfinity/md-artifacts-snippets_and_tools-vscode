import * as vscode from 'vscode';
import type { MessageText } from 'md-artifacts-client-lib-ts/vscode';

/** The texts of the codes that this extension raises itself; joined last, so they win over the shared ones. */
export const SNIPPETS_MESSAGES: ReadonlyMap<string, MessageText> = new Map([
	['render.contains_escape', () => vscode.l10n.t('Output contains terminal escape characters.')],
]);
