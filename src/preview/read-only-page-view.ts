import type { Html, HtmlView, PageParts } from 'md-artifacts-client-lib-ts/vscode';

/**
 * The frame of a preview page that runs no script; a subclass writes the body.
 *
 * Pattern: Template Method
 *
 * @example
 * class EmptyPreviewView extends ReadOnlyPageView<undefined> { protected body() { return '<p></p>'; } }
 */
export abstract class ReadOnlyPageView<M> implements HtmlView<M> {
	/**
	 * @param html - For the subclass to escape its values with.
	 * @example
	 * super(html);
	 */
	constructor(protected readonly html: Html) {}

	/**
	 * Writes the document around the body.
	 *
	 * @param model - What to show.
	 * @param page - CSP source and style links; no script runs, so the nonce is unused.
	 * @returns The document.
	 * @example
	 * view.render(model, page);
	 */
	render(model: M, page: PageParts): string {
		return /* html */`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${page.cspSource};">
${page.styles}
</head>
<body class="popup-body">${this.body(model)}</body>
</html>`;
	}

	/**
	 * The inside of `<body>`, every value escaped.
	 *
	 * @param model - What to show.
	 * @returns The HTML.
	 * @example
	 * this.body(model);
	 */
	protected abstract body(model: M): string;
}
