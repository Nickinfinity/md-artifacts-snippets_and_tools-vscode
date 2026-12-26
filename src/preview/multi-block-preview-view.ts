import * as vscode from 'vscode';
import type { Html } from 'md-artifacts-client-lib-ts/vscode';
import type { CodeHighlighter } from '../shared/code-highlighter.js';
import type { ParsedArtifactFile, ParsedBlock } from '../types/parsed-artifact.types.js';
import { ReadOnlyPageView } from './read-only-page-view.js';

/**
 * What the preview of a multi-block artifact shows.
 *
 * Pattern: DTO
 *
 * @example
 * const model: MultiBlockPreview = { artifact };
 */
export interface MultiBlockPreview {
	/** The artifact; every text in it is untrusted. */
	readonly artifact: ParsedArtifactFile;
}

/**
 * All blocks of an artifact, stacked and read-only.
 *
 * Pattern: Template Method (concrete)
 *
 * @example
 * const view = new MultiBlockPreviewView(html, highlighter);
 */
export class MultiBlockPreviewView extends ReadOnlyPageView<MultiBlockPreview> {
	/**
	 * @param html - Escapes every value of the artifact.
	 * @param highlighter - Highlights the code of each block.
	 * @example
	 * new MultiBlockPreviewView(html, highlighter);
	 */
	constructor(html: Html, private readonly highlighter: CodeHighlighter) {
		super(html);
	}

	/**
	 * @param model - The artifact.
	 * @returns Header, blocks, path and hint.
	 * @example
	 * this.body({ artifact });
	 */
	protected body({ artifact: a }: MultiBlockPreview): string {
		const e = (text: string): string => this.html.escape(text);
		const title    = e(a.frontmatter.title || a.fileName);
		const type     = e(a.frontmatter.artifactType);
		const lang     = a.frontmatter.language ? e(a.frontmatter.language) : '';
		const tagsHtml = (a.frontmatter.tags ?? []).map(t => `<span class="tag">${e(t)}</span>`).join('');
		const blocksHtml = a.blocks.map(b => this.block(b, a.frontmatter.language)).join('\n');

		return /* html */`
    <h1>${title}</h1>
    <div class="badges">
      <span class="badge">${type}</span>
      ${lang ? `<span class="badge lang">${lang}</span>` : ''}
    </div>
    ${tagsHtml ? `<div class="tags">${tagsHtml}</div>` : ''}
    ${blocksHtml}
    <p class="path">${e(a.relativePath)}</p>
    <p class="hint">${e(vscode.l10n.t('Press Enter to choose a block.'))}</p>`;
	}

	/**
	 * One block: heading, description, code, variable names.
	 *
	 * @param b - The block.
	 * @param language - Language of the file, for a block that names none.
	 * @returns The HTML.
	 * @example
	 * this.block(a.blocks[0], 'bash');
	 */
	private block(b: ParsedBlock, language: string | undefined): string {
		const e = (text: string): string => this.html.escape(text);
		const varCodes = b.vars.map(v => `<code>${e(v.name)}</code>`).join(' · ');
		const varsRow  = b.vars.length > 0 ? `<p class="muted block-vars">${varCodes}</p>` : '';
		return /* html */`
    <h2 class="block-heading">${e(b.heading)}</h2>
    ${b.description ? `<p class="desc">${e(b.description)}</p>` : ''}
    ${this.highlighter.renderCodeHtml(b.code, b.fenceLang ?? language)}
    ${varsRow}`;
	}
}
