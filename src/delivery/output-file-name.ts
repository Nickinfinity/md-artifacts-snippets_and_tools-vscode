import type { LanguageCatalog } from 'md-artifacts-client-lib-ts/core';
import type { KindPresenter } from '../kinds/kind-presenter.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';

/**
 * Where the name of a template's file can come from; precedence fills the gaps.
 *
 * Pattern: DTO
 *
 * @example
 * const parts: TemplateNameParts = { typed: 'Button', langId: 'tsx' };
 */
interface TemplateNameParts {
    /** The name the user typed (may already carry its own extension). */
    readonly typed?: string;
    /** Frontmatter `extension:`, with or without a leading dot. */
    readonly frontmatterExt?: string;
    /** Fence language id, the last-resort source of the extension. */
    readonly langId?: string;
    /** Base name when nothing is typed. */
    readonly fallbackBase?: string;
}

/**
 * The file name to propose for a note's output. A value that could leave one path segment
 * throws; it is never sanitised.
 *
 * Pattern: Strategy
 *
 * @example
 * const names = new OutputFileName(kinds, new LanguageCatalog(LANGUAGE_TABLES));
 */
export class OutputFileName {
    /** Characters and sequences that must never reach a file name. */
    private static readonly PATH_INJECTION_RE = /[/\\\0]|\.\./;

    /**
     * @param kinds - Says which key of a type names its file.
     * @param languages - Gives the extension of a fence language.
     * @example
     * new OutputFileName(kinds, languages);
     */
    constructor(
        private readonly kinds: Pick<KindPresenter, 'getEntry'>,
        private readonly languages: Pick<LanguageCatalog, 'extension' | 'normalize'>,
    ) {}

    /**
     * The name for a note: its `target:` where the type names files by it, else base and extension.
     * The base is the title, else the file name of the note.
     *
     * @param note - The note to be written.
     * @returns The default of the name question.
     * @throws {Error} When `target:`, `extension:` or the base carries a separator, `..` or NUL.
     * @example
     * names.propose(note); // 'CLAUDE.md'
     */
    propose({ frontmatter, fileName }: ParsedArtifactFile): string {
        const fallbackBase = frontmatter.title || fileName;
        const type = frontmatter.artifactType;
        if (type && this.kinds.getEntry(type).outputNameKey === 'target') {
            return this.agentName({ target: frontmatter.target, fallbackBase });
        }
        return this.templateName({ frontmatterExt: frontmatter.extension, langId: frontmatter.language, fallbackBase });
    }

    /**
     * Extension precedence: typed name, then frontmatter `extension:`, then fence language.
     *
     * @param parts - The sources.
     * @returns The file name, such as `Button.tsx`.
     * @throws {Error} When `typed` or `frontmatterExt` carries a separator, `..` or NUL.
     * @example
     * names.templateName({ typed: 'Button', frontmatterExt: '.mjs' }); // 'Button.mjs'
     */
    templateName(parts: TemplateNameParts): string {
        const typed = parts.typed?.trim() ?? '';
        const fmExt = parts.frontmatterExt?.trim() ?? '';
        if (typed !== '') { this.refuseInjection(typed, 'filename'); }
        if (fmExt !== '') { this.refuseInjection(fmExt, 'extension'); }

        // ── A typed name with its own extension is authoritative ──
        if (typed !== '' && this.carriesExtension(typed)) { return typed; }

        const rawBase = typed === '' ? (parts.fallbackBase?.trim() ?? '') : typed;
        const base = this.stripTrailingDots(rawBase) || 'template';
        const ext = this.extensionOf(fmExt, parts.langId);
        return ext === '' ? base : `${base}.${ext}`;
    }

    /**
     * An agent's `target:` is the whole file name, used as it is: `.cursorrules` must not become
     * `.cursorrules.md`. Without it the base gets `.md`.
     *
     * @param parts - `target` of the frontmatter and the base to fall back to.
     * @returns The file name.
     * @throws {Error} When the one used carries a separator, `..` or NUL.
     * @example
     * names.agentName({ target: '', fallbackBase: 'Claude reviewer' }); // 'Claude reviewer.md'
     */
    agentName(parts: { readonly target?: string; readonly fallbackBase?: string }): string {
        const target = parts.target?.trim() ?? '';
        if (target !== '') {
            this.refuseInjection(target, 'target');
            return target;
        }
        const base = this.stripTrailingDots(parts.fallbackBase?.trim() ?? '') || 'agent';
        this.refuseInjection(base, 'filename');
        return this.carriesExtension(base) ? base : `${base}.md`;
    }

    /**
     * @param value - Untrusted text that goes into a file name.
     * @param label - What it is, for the message.
     * @returns Nothing when it stays inside one path segment.
     * @throws {Error} When it holds `/`, `\`, `..` or NUL.
     * @example
     * this.refuseInjection('../x', 'filename'); // throws
     */
    private refuseInjection(value: string, label: string): void {
        if (OutputFileName.PATH_INJECTION_RE.test(value)) {
            throw new Error(`Invalid ${label}: "${value}" contains a path separator, "..", or a NUL byte.`);
        }
    }

    /**
     * @param name - A file name.
     * @returns Whether it ends in `.<ext>`; a dotfile does not.
     * @example
     * this.carriesExtension('.gitignore'); // false
     */
    private carriesExtension(name: string): boolean {
        const lastDot = name.lastIndexOf('.');
        return lastDot > 0 && lastDot < name.length - 1;
    }

    /**
     * A scan, not `/\.+$/`, which backtracks (S8786).
     *
     * @param base - A base name.
     * @returns It without trailing dots.
     * @example
     * this.stripTrailingDots('name...'); // 'name'
     */
    private stripTrailingDots(base: string): string {
        let end = base.length;
        while (end > 0 && base[end - 1] === '.') { end--; }
        return base.slice(0, end);
    }

    /**
     * @param fmExt - Frontmatter extension, already checked; may be `''`.
     * @param langId - Fence language.
     * @returns The extension without a dot, or `''`.
     * @example
     * this.extensionOf('', 'python'); // 'py'
     */
    private extensionOf(fmExt: string, langId: string | undefined): string {
        if (fmExt !== '') { return fmExt.replace(/^\.+/, ''); }
        const lang = langId?.trim();
        return lang ? this.languages.extension(this.languages.normalize(lang)) : '';
    }
}
