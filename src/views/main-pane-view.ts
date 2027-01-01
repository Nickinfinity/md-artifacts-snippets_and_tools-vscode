import type { HtmlView, PageParts } from 'md-artifacts-client-lib-ts/vscode';
import type { MultiBlockPreview } from '../preview/multi-block-preview-view.js';
import type { PreviewState } from '../preview/preview-pane.js';
import type { Preview } from '../preview/preview-view.js';

/**
 * What the main pane shows: its own page or a preview.
 *
 * Pattern: DTO
 *
 * @example
 * const model: MainPaneModel = { kind: 'idle' };
 */
export type MainPaneModel = { readonly kind: 'idle' } | PreviewState;

/**
 * Picks the page for what the pane shows. Each page comes from its own view, unchanged.
 *
 * Pattern: Composite
 *
 * @example
 * const view = new MainPaneView(idle, single, multi, empty);
 */
export class MainPaneView implements HtmlView<MainPaneModel> {
	/**
	 * @param idle - The page with no preview.
	 * @param single - The preview of one block.
	 * @param multi - The preview of all blocks.
	 * @param empty - The preview with nothing picked.
	 * @example
	 * new MainPaneView(idleView, previewView, multiBlockPreviewView, emptyPreviewView);
	 */
	constructor(
		private readonly idle: HtmlView<undefined>,
		private readonly single: HtmlView<Preview>,
		private readonly multi: HtmlView<MultiBlockPreview>,
		private readonly empty: HtmlView<undefined>,
	) {}

	/**
	 * @param model - What to show.
	 * @param page - Nonce, CSP source and style links of this render.
	 * @returns The document of the view that the model asks for.
	 * @example
	 * view.render({ kind: 'empty' }, page);
	 */
	render(model: MainPaneModel, page: PageParts): string {
		switch (model.kind) {
			case 'idle': return this.idle.render(undefined, page);
			case 'empty': return this.empty.render(undefined, page);
			case 'multi': return this.multi.render(model, page);
			case 'single': return this.single.render(model, page);
		}
	}
}
