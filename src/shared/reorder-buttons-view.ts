import * as vscode from 'vscode';
import type { Html } from 'md-artifacts-client-lib-ts/vscode';
import type { HtmlPart } from './html-part.js';

/**
 * Where an item stands in its list, and which element its buttons move.
 *
 * Pattern: DTO
 *
 * @example
 * const buttons: ReorderButtons = { item: 'var-row', index: 0, total: 2 };
 */
export interface ReorderButtons {
	/** Class of the element the buttons move (e.g. `'var-row'`). */
	readonly item: string;
	/** The item's position in its list. */
	readonly index: number;
	/** Number of items in the list. */
	readonly total: number;
	/** 🔒 TRUSTED markup, written as it is on both buttons: never a note's or a page's text. */
	readonly attrs?: string;
}

/**
 * The ↑/↓ buttons of every list that can be reordered: block cards, sub-sets and variable rows.
 * An item is any element with a known class; its buttons name that class in `data-reorder`, so
 * nested lists never confuse which element a click moves. The behaviour in the page is
 * `REORDER_CLIENT_JS` (`reorder.clientJs.ts`).
 *
 * Pattern: Composite (leaf)
 *
 * @example
 * new ReorderButtonsView(new Html()).html({ item: 'block-card', index: 0, total: 2 });
 */
export class ReorderButtonsView implements HtmlPart<ReorderButtons> {
	/**
	 * @param escaper - Escapes the class and the labels.
	 * @returns The view.
	 * @example
	 * new ReorderButtonsView(new Html());
	 */
	constructor(private readonly escaper: Html) {}

	/**
	 * Writes the two buttons. `↑` is disabled on the first item and `↓` on the last; the client
	 * keeps that true after every move, add and remove.
	 *
	 * @param model - The item and its place; `attrs` is trusted markup.
	 * @returns The two `<button class="reorder-btn">` elements.
	 * @example
	 * view.html({ item: 'block-card', index: 0, total: 2, attrs: ' data-block="0"' });
	 */
	html(model: ReorderButtons): string {
		const { index, total } = model;
		return this.button(model, 'up', vscode.l10n.t('Move up'), '↑', index === 0)
			+ this.button(model, 'down', vscode.l10n.t('Move down'), '↓', index === total - 1);
	}

	/**
	 * One of the two buttons.
	 *
	 * @param model    - The item and the extra attributes.
	 * @param action   - Direction the client reads.
	 * @param label    - Localised title and accessible name.
	 * @param glyph    - The arrow.
	 * @param disabled - True at the end of the list.
	 * @returns The button.
	 * @example
	 * this.button(model, 'up', 'Move up', '↑', true);
	 */
	private button(model: ReorderButtons, action: 'up' | 'down', label: string, glyph: string, disabled: boolean): string {
		const safe = this.escaper.escape(label);
		return `<button class="reorder-btn" data-reorder="${this.escaper.escape(model.item)}" data-action="${action}"${model.attrs ?? ''}${disabled ? ' disabled' : ''}`
			+ ` title="${safe}" aria-label="${safe}">${glyph}</button>`;
	}
}
