import * as vscode from 'vscode';
import type { Html, HtmlView, PageParts } from 'md-artifacts-client-lib-ts/vscode';
import type { KindPresenter } from '../kinds/kind-presenter.js';
import type { CodeHighlighter } from '../shared/code-highlighter.js';
import type { HtmlPart } from '../shared/html-part.js';
import type { ParsedArtifactFile, ParsedVar } from '../types/parsed-artifact.types.js';
import { PREVIEW_CLIENT_JS } from '../ui/panels/artifactPicker/preview.clientJs.js';
import type { CodeBlock } from './code-block-view.js';

/**
 * What the preview of a one-block artifact shows.
 *
 * Pattern: DTO
 *
 * @example
 * const model: Preview = { artifact, varSources: { 'VK-host': 'Servers' }, insertAvailable: false };
 */
export interface Preview {
	/** The artifact; every text in it is untrusted. */
	readonly artifact: ParsedArtifactFile;
	/** `{ varName → setName }` for the `from:` badges of Variable Sets. */
	readonly varSources?: Readonly<Record<string, string>>;
	/** Whether an editor tab is open to insert into; `true` when absent. */
	readonly insertAvailable?: boolean;
}

/**
 * The interactive preview page: the editable code area inside the script of `PREVIEW_CLIENT_JS`,
 * which shares one `acquireVsCodeApi()` with it.
 *
 * Pattern: Composite
 *
 * @example
 * const view = new PreviewView(html, kinds, highlighter, new CodeBlockView(html, highlighter));
 */
export class PreviewView implements HtmlView<Preview> {
	/**
	 * @param html - Escapes every value of the artifact.
	 * @param kinds - Says which button a type gets.
	 * @param highlighter - Labels the variables.
	 * @param codeBlock - The code area.
	 * @example
	 * new PreviewView(html, kinds, highlighter, codeBlock);
	 */
	constructor(
		private readonly html: Html,
		private readonly kinds: KindPresenter,
		private readonly highlighter: CodeHighlighter,
		private readonly codeBlock: HtmlPart<CodeBlock>,
	) {}

	/**
	 * Writes the whole page.
	 *
	 * @param model - What to show.
	 * @param page - Nonce, CSP source and style links of this render.
	 * @returns The document.
	 * @example
	 * view.render({ artifact }, page);
	 */
	render(model: Preview, page: PageParts): string {
		const a = model.artifact;
		const title = this.escape(a.frontmatter.title || a.fileName);
		const desc  = a.frontmatter.description ? this.escape(a.frontmatter.description) : '';
		const tags  = (a.frontmatter.tags ?? []).map(t => `<span class="tag">${this.escape(t)}</span>`).join('');
		const lang  = a.frontmatter.language ? this.escape(a.frontmatter.language) : '';
		// The data-lang text is escaped twice, as the page always was: once here, once by the code block.
		const code  = this.codeBlock.html({ code: a.code, language: a.frontmatter.language, dataLang: lang });

		return /* html */`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src ${page.cspSource} 'unsafe-inline'; script-src 'nonce-${page.nonce}';">
${page.styles}
</head>
<body class="popup-body">
  <h1>${title}</h1>
  ${this.badges(a, lang)}
  ${desc ? `<p class="desc">${desc}</p>` : ''}
  ${tags ? `<div class="tags">${tags}</div>` : ''}
  <div class="dirty-notice" id="dirtyNotice" hidden>
    ${this.escape(vscode.l10n.t('Temporary changes — they affect this insert only. Click Overwrite to save them to the {0}.', '{{mdFile}}')).replace('{{mdFile}}', '<code>.md</code>')}
  </div>
  ${code}
  <div class="slabel">${this.escape(vscode.l10n.t('Variables'))}</div>
  <div id="varsSection">
    <div class="inputs" id="varInputs">${this.inputs(a.vars, model.varSources ?? {})}</div>
  </div>
  <div class="vars-resize-handle" id="varsResizeHandle" role="separator" aria-orientation="horizontal"
       aria-label="${this.escape(vscode.l10n.t('Resize the variables section'))}" tabindex="0"></div>
  ${this.actions(a, model.insertAvailable ?? true)}
  <p class="path">${this.escape(a.relativePath)}</p>
<script nonce="${page.nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  ${PREVIEW_CLIENT_JS}
})();
</script>
</body>
</html>`;
	}

	/**
	 * Type, language, env and target pills.
	 *
	 * @param a - The artifact.
	 * @param lang - Its language, already escaped.
	 * @returns The HTML.
	 * @example
	 * this.badges(a, 'bash');
	 */
	private badges(a: ParsedArtifactFile, lang: string): string {
		const { artifactType, env, target } = a.frontmatter;
		const envPill    = env ? `<span class="pill">${this.escape(vscode.l10n.t('env: {0}', env))}</span>` : '';
		const targetPill = target ? `<span class="pill">${this.escape(vscode.l10n.t('target: {0}', target))}</span>` : '';
		return /* html */`<div class="badges">
    <span class="badge">${this.escape(artifactType)}</span>
    ${lang ? `<span class="badge lang">${lang}</span>` : ''}
    ${envPill}${targetPill}
  </div>`;
	}

	/**
	 * One input per variable, or the note that there is none.
	 *
	 * @param vars - The variables of the artifact.
	 * @param sources - Which Variable Set filled which variable.
	 * @returns The HTML.
	 * @example
	 * this.inputs(a.vars, {});
	 */
	private inputs(vars: readonly ParsedVar[], sources: Readonly<Record<string, string>>): string {
		if (vars.length === 0) {
			return `<p class="muted">${this.escape(vscode.l10n.t('No variables defined.'))}</p>`;
		}
		return vars.map(v => {
			const src = sources[v.name];
			const badge = src ? `<span class="var-source" data-var-source="${this.escape(v.name)}">${this.escape(vscode.l10n.t('from: {0}', src))}</span>` : '';
			const name = this.escape(v.name);
			const label = this.escape(this.highlighter.label(v.name));
			return `
             <div class="input-row">
               <label for="v-${name}">${label}</label>
               <input id="v-${name}" data-var="${name}" type="text"
                      value="${this.escape(v.defaultValue)}" placeholder="${label}">
               ${badge}
             </div>`;
		}).join('');
	}

	/**
	 * The buttons. A whole-file type writes into the workspace ("Create File") and a terminal-only
	 * type sends to the terminal: neither needs an editor, so only the others hide Insert.
	 *
	 * @param a - The artifact.
	 * @param insertAvailable - Whether an editor tab is open.
	 * @returns The HTML.
	 * @example
	 * this.actions(a, false);
	 */
	private actions(a: ParsedArtifactFile, insertAvailable: boolean): string {
		const writesFile = this.kinds.writesWholeFile(a.frontmatter.artifactType);
		const primaryLabel = writesFile ? vscode.l10n.t('Create File') : vscode.l10n.t('Insert');
		const needsEditor = !writesFile && !this.kinds.isTerminalOnly(a.frontmatter.artifactType);
		const insertHidden = needsEditor && !insertAvailable ? ' hidden' : '';
		return /* html */`<div class="actions">
    <button class="btn btn-insert"    id="insertBtn"${insertHidden}>${this.escape(primaryLabel)}</button>
    <button class="btn btn-secondary" id="copyBtn">${this.escape(vscode.l10n.t('Copy'))}</button>
    <button class="btn btn-secondary" id="overwriteBtn" hidden>${this.escape(vscode.l10n.t('Overwrite'))}</button>
    <button class="btn btn-secondary" id="editBtn">${this.escape(vscode.l10n.t('Edit'))}</button>
    <button class="btn btn-cancel"    id="cancelBtn">${this.escape(vscode.l10n.t('Cancel'))}</button>
  </div>`;
	}

	/**
	 * Escapes a text for a tag body or a quoted attribute.
	 *
	 * @param text - Any text.
	 * @returns The escaped text.
	 * @example
	 * this.escape('<b>');
	 */
	private escape(text: string): string {
		return this.html.escape(text);
	}
}
