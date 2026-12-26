/**
 * Writes one part of a page. A view of a whole page implements the package's `HtmlView` and takes
 * its parts by constructor as this interface.
 *
 * Pattern: Composite (component)
 *
 * @example
 * class TagsFieldView implements HtmlPart<TagsField> { html(field: TagsField): string { … } }
 */
export interface HtmlPart<M> {
	/**
	 * Writes the HTML. The view escapes every value of the model for the place where it goes.
	 *
	 * @param model - What to show; its texts are untrusted.
	 * @returns The HTML of the part.
	 * @example
	 * part.html({ tags: ['cli'] });
	 */
	html(model: M): string;
}
