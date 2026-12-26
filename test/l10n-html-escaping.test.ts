import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * W6 follow-up SEC guard: a `vscode.l10n.t(...)` result is a bundle value —
 * translator-supplied at runtime, not a developer literal — so it must never
 * land in webview HTML unescaped. Three sites did: two in
 * `settings.panel.ts`, one in the preview page. All three escaped the
 * `{0}` *argument* but not the outer `l10n.t(...)` call itself.
 *
 * The fix shape (already correct elsewhere in this tree, e.g.
 * `preview-view.ts`'s `env`/`target` pills): keep markup OUT of the bundle
 * string, pass only text through `l10n.t`, then wrap the escaped text in tags
 * at the call site — `` `<strong>${e(vscode.l10n.t('Obsidian vault'))}</strong>` ``,
 * never `l10n.t('...{0}...', '<strong>...</strong>')`.
 *
 * This guard is a direct-interpolation scanner, not a fixed-string diff: it
 * flags every `${vscode.l10n.t(` that is not immediately wrapped by `e(` or
 * `html.escape(`, so re-introducing any of the three (or a fresh unescaped call)
 * fails it — not just the exact current text.
 */

const ROOT = path.resolve(__dirname, '..', '..');

/**
 * Strips block and line comments so the scan sees code only.
 *
 * @param source - Raw TypeScript source text.
 * @returns The source with comments blanked out.
 *
 * @example
 * stripComments("if (x) {} // was if (y) {}"); // → "if (x) {} "
 */
function stripComments(source: string): string {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');
}

/**
 * Finds every `${vscode.l10n.t(` template interpolation in `src` that is not
 * immediately preceded by an escaping call (`e(` or `html.escape(`), i.e. the
 * bundle value would land in HTML raw.
 *
 * @param src - Comment-stripped source text.
 * @returns One entry per offending interpolation, `{ line, snippet }`.
 *
 * @example
 * findUnescapedL10nInterpolations("`<p>${vscode.l10n.t('hi')}</p>`")
 * // → [{ line: 1, snippet: "${vscode.l10n.t('hi')" }]
 */
function findUnescapedL10nInterpolations(src: string): { line: number; snippet: string }[] {
    const offenders: { line: number; snippet: string }[] = [];
    const re = /\$\{(e|html\.escape)?\(?vscode\.l10n\.t\(/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(src)) !== null) {
        const wrapped = match[1] !== undefined;
        if (!wrapped) {
            const line = src.slice(0, match.index).split('\n').length;
            offenders.push({ line, snippet: src.slice(match.index, match.index + 80).replace(/\n/g, ' ') });
        }
    }
    return offenders;
}

/**
 * Reads a `src/`-relative file, strips comments, and returns any unescaped
 * `l10n.t` interpolations found in it.
 *
 * @param relPath - Path relative to `src/`.
 * @returns Offending interpolations, if any.
 *
 * @example
 * scan('ui/panels/settings.panel.ts')
 */
function scan(relPath: string): { line: number; snippet: string }[] {
    const src = stripComments(fs.readFileSync(path.join(ROOT, 'src', relPath), 'utf8'));
    return findUnescapedL10nInterpolations(src);
}

suite('l10n — bundle values never reach webview HTML unescaped', () => {
    test('settings.panel.ts wraps every l10n.t interpolation in html.escape', () => {
        const offenders = scan('ui/panels/settings.panel.ts');
        assert.deepStrictEqual(offenders, [],
            `unescaped vscode.l10n.t(...) interpolation(s) in settings.panel.ts:\n${
                offenders.map(o => `  line ${o.line}: ${o.snippet}`).join('\n')}`);
    });

    for (const view of [
        'preview/preview-view.ts', 'preview/multi-block-preview-view.ts', 'preview/empty-preview-view.ts', 'preview/code-block-view.ts',
        'preview/var-set-diff-view.ts', 'shared/tags-field-view.ts', 'shared/reorder-buttons-view.ts',
    ]) test(`${view} wraps every l10n.t interpolation in an escape`, () => {
        const offenders = scan(view);
        assert.deepStrictEqual(offenders, [],
            `unescaped vscode.l10n.t(...) interpolation(s) in ${view}:\n${
                offenders.map(o => `  line ${o.line}: ${o.snippet}`).join('\n')}`);
    });
});

/**
 * Part 3 guard: a client-script `scriptString`-wrapped localised constant that lands
 * in HTML (an attribute or `innerHTML`) must be escaped BEFORE it is quoted
 * as a JS string literal — `html.scriptString(html.escape(...))`. `scriptString` alone guarantees a
 * valid JS string literal and nothing more; these client scripts then build
 * HTML by concatenation, so the value crosses a second boundary `scriptString` never
 * covered. Proven exploitable: bundle value `Bloque" onmouseover="alert(1)`
 * breaks out of a `placeholder="..."` attribute with `scriptString` alone, and is
 * contained once `escape` runs first.
 *
 * This is a shape scanner, not a fixed-string diff, so it catches a *new*
 * site introduced later in the same wrong shape — not just today's 10. It
 * must also stay silent on a constant that only ever reaches `.textContent`
 * or an `errors.push({ msg })` object: escaping those double-escapes and
 * renders entities literally in the UI.
 */
suite('l10n — scriptString client-script constants never reach an HTML sink unescaped', () => {
    /**
     * Finds every `const NAME = html.scriptString(...)` declaration in `src` and records
     * whether its argument already contains an `html.escape(` call.
     *
     * @param src - Comment-stripped source text.
     * @returns Map of constant name → "already escaped".
     *
     * @example
     * findScriptConsts("const X_JS = html.scriptString(html.escape(vscode.l10n.t('Hi')));")
     * // → Map { 'X_JS' => true }
     */
    function findScriptConsts(src: string): Map<string, boolean> {
        const out = new Map<string, boolean>();
        const re = /const\s+(\w+)\s*=\s*(?:[\w.]+\.)?scriptString\(([\s\S]*?)\);/g;
        let match: RegExpExecArray | null;
        while ((match = re.exec(src)) !== null) {
            out.set(match[1], /\.escape\(/.test(match[2]));
        }
        return out;
    }

    /**
     * Finds every `${NAME}` usage of a known `scriptString` constant and classifies
     * the line it appears on as an HTML sink (attribute/`innerHTML` text) or
     * a safe sink (`.textContent`, or an `errors.push({ msg })`-style object).
     *
     * @param src - Comment-stripped source text.
     * @param constNames - Names returned by {@link findScriptConsts}.
     * @returns One entry per usage, tagged `isSafe` / `isHtmlSink`.
     *
     * @example
     * findUsages("box.innerHTML = '<p>' + ${X_JS} + '</p>';", ['X_JS'])
     * // → [{ name: 'X_JS', line: 1, isSafe: false, isHtmlSink: true, text: '...' }]
     */
    function findUsages(
        src: string,
        constNames: string[],
    ): { name: string; line: number; isSafe: boolean; isHtmlSink: boolean; text: string }[] {
        const usages: { name: string; line: number; isSafe: boolean; isHtmlSink: boolean; text: string }[] = [];
        const lines = src.split('\n');
        lines.forEach((line, i) => {
            for (const name of constNames) {
                if (!line.includes(`\${${name}}`)) { continue; }
                const isSafe = /\.textContent\s*=|field:\s*'\w+',\s*msg:/.test(line);
                const isHtmlSink = /innerHTML|'<|">|placeholder="|aria-label="/.test(line);
                usages.push({ name, line: i + 1, isSafe, isHtmlSink, text: line.trim() });
            }
        });
        return usages;
    }

    /**
     * Scans a `src/`-relative client-script file for `scriptString` constants that
     * reach an HTML sink without an inner `escape(`.
     *
     * @param relPath - Path relative to `src/`.
     * @param atLeast - Constants the file is known to hold: a search that finds fewer looks for the wrong spelling.
     * @returns Offending usages, if any.
     *
     * @example
     * scanClientScript('ui/panels/artifactPicker/preview.clientJs.ts', 2)
     */
    function scanClientScript(relPath: string, atLeast: number): { name: string; line: number; text: string }[] {
        const src = stripComments(fs.readFileSync(path.join(ROOT, 'src', relPath), 'utf8'));
        const consts = findScriptConsts(src);
        assert.ok(consts.size >= atLeast, `found ${consts.size} scriptString constants in ${relPath}, expected at least ${atLeast}`);
        const usages = findUsages(src, [...consts.keys()]);
        return usages
            .filter(u => u.isHtmlSink && !(u.isSafe && !u.isHtmlSink) && !consts.get(u.name))
            .map(({ name, line, text }) => ({ name, line, text }));
    }

    test('form.clientJs.ts escapes every scriptString constant before it reaches HTML', () => {
        const offenders = scanClientScript('ui/panels/artifactForm/form.clientJs.ts', 14);
        assert.deepStrictEqual(offenders, [],
            `scriptString constant(s) reach HTML without escape in form.clientJs.ts:\n${
                offenders.map(o => `  line ${o.line} (${o.name}): ${o.text}`).join('\n')}`);
    });

    test('preview.clientJs.ts escapes every scriptString constant before it reaches HTML', () => {
        const offenders = scanClientScript('ui/panels/artifactPicker/preview.clientJs.ts', 2);
        assert.deepStrictEqual(offenders, [],
            `scriptString constant(s) reach HTML without escape in preview.clientJs.ts:\n${
                offenders.map(o => `  line ${o.line} (${o.name}): ${o.text}`).join('\n')}`);
    });

    test('does not flag a constant that only reaches .textContent or an errors object', () => {
        const src = [
            "const SAFE_JS = html.scriptString(vscode.l10n.t('Invalid name.'));",
            'nameError.textContent = ${SAFE_JS};',
            "errors.push({ field: 'title', msg: ${SAFE_JS} });",
        ].join('\n');
        const consts = findScriptConsts(src);
        const usages = findUsages(src, [...consts.keys()]);
        assert.strictEqual(usages.length, 2);
        assert.ok(usages.every(u => u.isSafe), 'safe-sink usages must not be flagged as HTML sinks');
    });
});
