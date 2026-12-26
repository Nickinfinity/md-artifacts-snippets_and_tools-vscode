import * as vscode from 'vscode';
import type { Html } from 'md-artifacts-client-lib-ts/vscode';
import type { HtmlPart } from './html-part.js';

/**
 * What the tags field shows.
 *
 * Pattern: DTO
 *
 * @example
 * const field: TagsField = { tags: ['cli'], labelClass: 'slabel' };
 */
export interface TagsField {
	/** Tag texts from a note: untrusted. */
	readonly tags: readonly string[];
	/** Class of the label; the two forms style their labels differently. */
	readonly labelClass?: string;
}

/**
 * The editable tags field of the artifact form and the variable-set form: label, chips and the
 * add-tag input. Its behaviour in the page is `TAGS_FIELD_CLIENT_JS` (`tags-field.clientJs.ts`).
 *
 * Pattern: Composite (leaf)
 *
 * @example
 * new TagsFieldView(new Html()).html({ tags: ['api'] });
 */
export class TagsFieldView implements HtmlPart<TagsField> {
	/**
	 * @param escaper - Escapes every text of the model.
	 * @returns The view.
	 * @example
	 * new TagsFieldView(new Html());
	 */
	constructor(private readonly escaper: Html) {}

	/**
	 * Writes the form section.
	 *
	 * @param model - The tags (untrusted) and the label class.
	 * @returns The `<div class="form-section">…</div>` markup.
	 * @example
	 * view.html({ tags: ['api'], labelClass: 'slabel' });
	 */
	html(model: TagsField): string {
		const { tags, labelClass = '' } = model;
		const chips = tags.map(tag => this.chip(tag)).join('');
		const labelAttr = labelClass !== '' ? ` class="${this.escaper.escape(labelClass)}"` : '';
		return `<div class="form-section">
  <div${labelAttr}>${this.escaper.escape(vscode.l10n.t('Tags'))}</div>
  <div class="tags-row" id="tags-row">
${chips}    <input type="text" id="tag-input" class="tag-input" placeholder="${this.escaper.escape(vscode.l10n.t('Add tag…'))}">
  </div>
</div>`;
	}

	/**
	 * One chip with its remove button. `data-tag` holds the escaped text because the client script
	 * reads it back out of the attribute.
	 *
	 * @param tag - Untrusted tag text.
	 * @returns The chip markup.
	 * @example
	 * this.chip('api');
	 */
	private chip(tag: string): string {
		const safe = this.escaper.escape(tag);
		const removeLabel = this.escaper.escape(vscode.l10n.t('Remove {0}', tag));
		return `    <span class="tag-chip">${safe}<button class="tag-remove" data-tag="${safe}" aria-label="${removeLabel}">×</button></span>\n`;
	}
}
