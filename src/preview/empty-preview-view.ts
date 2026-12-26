import * as vscode from 'vscode';
import { ReadOnlyPageView } from './read-only-page-view.js';

/**
 * The placeholder of a preview with nothing picked.
 *
 * Pattern: Template Method (concrete)
 *
 * @example
 * new EmptyPreviewView(new Html()).render(undefined, page);
 */
export class EmptyPreviewView extends ReadOnlyPageView<undefined> {
	/**
	 * @returns The one paragraph.
	 * @example
	 * this.body();
	 */
	protected body(): string {
		return `<p style="text-align:center;margin-top:40px">${this.html.escape(vscode.l10n.t('Select a file to preview'))}</p>`;
	}
}
