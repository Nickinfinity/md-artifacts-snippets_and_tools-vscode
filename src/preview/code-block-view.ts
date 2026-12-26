import * as vscode from 'vscode';
import type { Html } from 'md-artifacts-client-lib-ts/vscode';
import type { CodeHighlighter } from '../shared/code-highlighter.js';
import type { HtmlPart } from '../shared/html-part.js';
import { CODE_BLOCK_MIN_LINES } from '../types/constants.js';

/**
 * What a code block shows.
 *
 * Pattern: DTO
 *
 * @example
 * const model: CodeBlock = { code: 'const a = 1;', language: 'javascript', toolbar: false };
 */
export interface CodeBlock {
	/** Raw code; untrusted. */
	readonly code: string;
	/** highlight.js language id. */
	readonly language?: string;
	/** Text of `data-lang`, escaped by the view; `language` when absent. */
	readonly dataLang?: string;
	/** `false` drops the preview's expand toolbar (the form has its own button). */
	readonly toolbar?: boolean;
}

/**
 * The contenteditable code area with its line numbers. The `editable` modifier gives it the editor
 * border of `code-block.css`; the client script (`code-block.clientJs.ts`) renumbers on each keystroke.
 *
 * Pattern: Composite (leaf)
 *
 * @example
 * const view = new CodeBlockView(new Html(), new CodeHighlighter(new Html()));
 */
export class CodeBlockView implements HtmlPart<CodeBlock> {
	/**
	 * @param escaper - Escapes the values of the model.
	 * @param highlighter - Turns the code into rows.
	 * @example
	 * new CodeBlockView(escaper, highlighter);
	 */
	constructor(private readonly escaper: Html, private readonly highlighter: CodeHighlighter) {}

	/**
	 * Writes the toolbar (unless dropped) and the code area.
	 *
	 * @param model - The code and how to show it.
	 * @returns The HTML.
	 * @example
	 * view.html({ code: 'ls', language: 'bash' });
	 */
	html(model: CodeBlock): string {
		const rowsHtml = this.highlighter.renderCodeRowsHtml(model.code, model.language);
		const dataLang = this.escaper.escape(model.dataLang ?? model.language ?? '');
		const toolbar = model.toolbar === false ? '' : this.toolbar();
		return /* html */`${toolbar}
  <div id="codeWrapper" class="code-block-wrapper editable" contenteditable="true" spellcheck="false"
       style="--mda-code-min-lines: ${CODE_BLOCK_MIN_LINES}" data-lang="${dataLang}">${rowsHtml}</div>`;
	}

	/**
	 * The expand button above the code.
	 *
	 * @returns The HTML.
	 * @example
	 * this.toolbar();
	 */
	private toolbar(): string {
		const expandLabel = this.escaper.escape(vscode.l10n.t('Open this block in the editor'));
		return `
  <div class="code-toolbar">
    <button class="expand-editor-btn" id="expandCodeBtn" title="${expandLabel}"
            aria-label="${expandLabel}">⤢</button>
  </div>`;
	}
}
