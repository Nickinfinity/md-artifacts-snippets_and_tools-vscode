import hljs from 'highlight.js';
import type { Html } from 'md-artifacts-client-lib-ts/vscode';
import type { ParsedVar } from '../types/parsed-artifact.types.js';

/**
 * Matches a `<VK-Hint>` variable token — **opening or closing form** — where
 * `Hint` starts with a letter. Both forms name the *same* variable.
 *
 * The closing form exists for markdown-native payloads (flags, §7): unfenced,
 * `<VK-repo>` is a legal HTML open tag, so Obsidian renders it as an unclosed
 * custom element that swallows every block below it. Writing
 * `<VK-repo></VK-repo>` (or a lone `</VK-repo>`) leaves nothing open, so the
 * note renders — and both spellings resolve to the one variable.
 *
 * The one owner of token syntax: the highlighter and the form's live detection
 * both read it. The webview's `vkWrap` copy (client JS cannot import) is bound
 * to this by `test/vk-closing-tag.test.ts`.
 *
 * **Carries the `/g` flag**, so it holds `lastIndex` state. Only use it with
 * `matchAll` or `replace`/`replaceAll`, which reset `lastIndex` themselves;
 * never with a bare `.test()` or `.exec()` loop.
 *
 * @example
 * 'x = <VK-host>'.replaceAll(VK_TOKEN_RE, 'v')   // → 'x = v'
 * 'x = </VK-host>'.replaceAll(VK_TOKEN_RE, 'v')  // → 'x = v'
 */
export const VK_TOKEN_RE = /<\/?VK-([A-Za-z]\w*)>/g;

/**
 * Turns vault code into highlighted rows and reads its variable tokens. The code
 * is untrusted: it reaches the HTML only through `hljs` or `Html.escape`.
 *
 * Pattern: Facade
 *
 * @example
 * const highlighter = new CodeHighlighter(new Html());
 */
export class CodeHighlighter {
    /**
     * @param html - Escapes the code that no grammar highlights.
     * @example
     * new CodeHighlighter(new Html());
     */
    constructor(private readonly html: Html) {}

    /**
     * Lists the `<VK-hint>` tokens of `code`, once each, in order of first appearance.
     *
     * @param code - Typically the content of a code block.
     * @returns `{ name: 'VK-hint', defaultValue: '' }` entries, or `[]`.
     * @example
     * highlighter.extractVars('curl <VK-host>/<VK-path>');
     */
    extractVars(code: string): ParsedVar[] {
        const names = new Set(Array.from(code.matchAll(VK_TOKEN_RE), m => `VK-${m[1]}`));
        return Array.from(names, name => ({ name, defaultValue: '' }));
    }

    /**
     * Renders `code` as numbered rows inside `<div class="code-block-wrapper">`.
     *
     * @param code - Raw source; newlines split into rows.
     * @param fenceLang - Optional highlight.js language identifier.
     * @returns The HTML, or `''` for empty input.
     * @example
     * highlighter.renderCodeHtml('const x = <VK-val>;', 'javascript');
     */
    renderCodeHtml(code: string, fenceLang?: string): string {
        return code ? `<div class="code-block-wrapper">${this.rows(code, fenceLang)}</div>` : '';
    }

    /**
     * The same rows without the wrapper, for a caller that supplies its own.
     *
     * @param code - Raw source; newlines split into rows.
     * @param fenceLang - Optional highlight.js language identifier.
     * @returns The row HTML, or `''` for empty input.
     * @example
     * highlighter.renderCodeRowsHtml('const x = 1;', 'javascript');
     */
    renderCodeRowsHtml(code: string, fenceLang?: string): string {
        return code ? this.rows(code, fenceLang) : '';
    }

    /**
     * The human label of a variable: no `VK-`, `_` as spaces, first letter capital.
     * The result is not escaped.
     *
     * @param name - Full variable name.
     * @returns The label.
     * @example
     * highlighter.label('VK-min_price'); // 'Min price'
     */
    label(name: string): string {
        const hint   = name.startsWith('VK-') ? name.slice(3) : name;
        const joined = hint.replaceAll('_', ' ').toLowerCase();
        return joined.charAt(0).toUpperCase() + joined.slice(1);
    }

    /**
     * One numbered row per line.
     *
     * @param code - Non-empty source.
     * @param fenceLang - Optional language identifier.
     * @returns The joined rows.
     * @example
     * this.rows('a\nb');
     */
    private rows(code: string, fenceLang?: string): string {
        return code.split('\n').map((line, i) => {
            const content = line ? this.line(line, fenceLang) : '<br>'; // br: an empty inline span cannot hold a caret
            return `<div class="code-line-row"><span class="line-number" contenteditable="false">${i + 1}</span><span class="code-content">${content}</span></div>`;
        }).join('');
    }

    /**
     * Highlights one line of source code and wraps `<VK-xxx>` tokens in
     * `<span class="vk-var">` spans applied *after* syntax highlighting.
     *
     * VK tokens are replaced with inert identifier placeholders before the hljs
     * pass so the highlighter cannot split them across its own spans.
     *
     * @param line - Single line of raw source (no `\n`).
     * @param fenceLang - Optional highlight.js language identifier.
     * @returns HTML fragment for the line content (no block wrapper).
     *
     * @example
     * this.line('const x = <VK-val>;', 'javascript')
     * // → '<span class="hljs-keyword">const</span> x = <span class="vk-var">&lt;VK-val&gt;</span>;'
     */
    private line(line: string, fenceLang?: string): string {
        // ── Protect VK tokens before syntax highlight ────────────────────────────
        // Replace each <VK-xxx> with a plain identifier placeholder so hljs cannot
        // wrap its components in separate spans.  Placeholders use a unique index
        // and only safe identifier characters, guaranteeing they pass through hljs
        // as a single untouched text node.
        const tokenMap: [string, string][] = [];
        const safe = line.replaceAll(VK_TOKEN_RE, (match) => {
            const placeholder = `__VK${tokenMap.length}__`;
            tokenMap.push([placeholder, match]);
            return placeholder;
        });

        // ── Syntax-highlight or plain-escape ─────────────────────────────────────
        let marked: string;
        if (fenceLang) {
            try {
                marked = hljs.highlight(safe, { language: fenceLang }).value;
            } catch {
                marked = this.html.escape(safe);
            }
        } else {
            marked = this.html.escape(safe);
        }

        // ── Restore VK tokens as styled spans ────────────────────────────────────
        for (const [placeholder, original] of tokenMap) {
            const inner = original.slice(1, -1); // strip surrounding < >
            const span  = `<span class="vk-var">&lt;${inner}&gt;</span>`;
            marked = marked.replaceAll(placeholder, span);
        }

        return marked;
    }
}
