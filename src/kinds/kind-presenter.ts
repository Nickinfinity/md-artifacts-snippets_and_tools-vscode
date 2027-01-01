import type { Artifact, ArtifactContext, ArtifactsArray, ArtifactTypeFormConfig, LanguageMode } from '../types/artifact.types.js';
import type { InsertTarget, InvocationSurface } from '../types/delivery.types.js';
import type { ArtifactType, ParsedFrontmatter } from '../types/parsed-artifact.types.js';

/**
 * What the extension knows about each artifact type, answered from the table it
 * is built with. Adding a type or a flag is a change of the table only.
 *
 * Pattern: Registry, Adapter (the rows of the constant table as type questions)
 *
 * @example
 * const kinds = new KindPresenter(ARTIFACTS);
 */
export class KindPresenter {
    /**
     * @param table - The type rows, in the order every list follows.
     * @example
     * new KindPresenter(ARTIFACTS);
     */
    constructor(private readonly table: ArtifactsArray) {}

    /**
     * Locates the `ARTIFACTS` entry for a given type literal.
     *
     * **The one lookup by type.** No caller writes its own `ARTIFACTS.find`;
     * `test/artifact-type-config.test.ts` holds what it answers.
     *
     * Throws on miss so a caller passing an unrecognised type fails loudly instead
     * of silently receiving `undefined`.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns The matching `Artifact` entry.
     * @throws When no entry has a matching `type` field.
     *
     * @example
     * kinds.getEntry('Snippet'); // → { type: 'Snippet', dir: 'Snippets', form: { ... }, ... }
     * kinds.getEntry('Snippet').dir; // → 'Snippets'
     */
    getEntry(type: ArtifactType): Artifact {
        const entry = this.table.find(e => e.type === type);
        if (!entry) {
            throw new Error(`Unknown artifact type: ${type}`);
        }
        return entry;
    }

    /**
     * Returns the per-type form configuration for a create-form-enabled type.
     *
     * Throws when the requested type is not create-form-enabled (e.g.
     * `Variables`) — the form UI should never reach this code path
     * for an excluded type. Use `getCreateFormTypes()` to drive the type picker
     * so excluded types are never offered.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns The `ArtifactTypeFormConfig` for the type.
     * @throws When the type is unknown or `createForm !== true`.
     *
     * @example
     * kinds.getFormConfig('Command'); // → { language: { mode: 'locked', default: 'bash' }, label: { singular: 'command' }, multiBlock: true }
     */
    getFormConfig(type: ArtifactType): ArtifactTypeFormConfig {
        const entry = this.getEntry(type);
        if (entry.createForm !== true || !entry.form) {
            throw new Error(`Artifact type "${type}" is not create-form-enabled`);
        }
        return entry.form;
    }

    /**
     * Returns the language-selector mode (`free` | `locked` | `hidden`) for a
     * create-form-enabled type.
     *
     * Drives whether the form renders an enabled dropdown, a disabled pre-filled
     * field, or no language field at all.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns The `LanguageMode` for the type.
     * @throws When the type is not create-form-enabled.
     *
     * @example
     * kinds.getLanguageMode('Snippet'); // → 'free'
     * kinds.getLanguageMode('Command'); // → 'locked'
     */
    getLanguageMode(type: ArtifactType): LanguageMode {
        return this.getFormConfig(type).language.mode;
    }

    /**
     * Returns the default language for a create-form-enabled type.
     *
     * For `locked` mode this is the serializer's emitted language (e.g. `bash`
     * for `command`). For `free` mode this is the language new blocks start
     * with (`''` for plain text on `snippet`). For `hidden` mode this is the
     * fence info-string the serializer emits unconditionally.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns The default language string (may be empty).
     * @throws When the type is not create-form-enabled.
     *
     * @example
     * kinds.getDefaultLanguage('Command'); // → 'bash'
     * kinds.getDefaultLanguage('Snippet'); // → ''
     */
    getDefaultLanguage(type: ArtifactType): string {
        return this.getFormConfig(type).language.default ?? '';
    }

    /**
     * Returns the singular noun label for a create-form-enabled type.
     *
     * Drives dynamic UI strings such as `+ Add additional <singular>`,
     * `× This <singular> block will be deleted`, and `Delete entire <singular>`.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns The singular noun (e.g. `'snippet'`, `'command'`).
     * @throws When the type is not create-form-enabled.
     *
     * @example
     * kinds.getTypeSingular('Snippet'); // → 'snippet'
     */
    getTypeSingular(type: ArtifactType): string {
        return this.getFormConfig(type).label.singular;
    }

    /**
     * Returns whether a create-form-enabled type allows multiple blocks.
     *
     * `true` → the form renders the `+ Add additional <singular>` button.
     * `false` → single block forced; `+` and per-block `×` buttons never render.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns `true` when multi-block is allowed.
     * @throws When the type is not create-form-enabled.
     *
     * @example
     * kinds.canMultiBlock('Snippet'); // → true
     */
    canMultiBlock(type: ArtifactType): boolean {
        return this.getFormConfig(type).multiBlock;
    }

    /**
     * Returns every artifact type declared in `ARTIFACTS`, in declaration order.
     *
     * A type added to the table is in this list at once: no second list of types.
     *
     * @returns Array of every `ArtifactType` literal.
     *
     * @example
     * kinds.getAllTypes(); // → ['Snippet', 'AIAgentsConfig', 'Command', 'Template', 'Variables']
     */
    getAllTypes(): ArtifactType[] {
        return this.table.map(e => e.type);
    }

    /**
     * Returns the list of types that surface in the create-flow type picker.
     *
     * Derived from `ARTIFACTS` — any entry with `createForm === true` is
     * included. Adding a new create-form type is a `constants.ts` change only;
     * downstream pickers and tests pick it up automatically.
     *
     * @returns Array of `ArtifactType` literals (order matches `ARTIFACTS` order).
     *
     * @example
     * kinds.getCreateFormTypes(); // → ['Snippet', 'AIAgentsConfig', 'Command', 'Template']
     */
    getCreateFormTypes(): ArtifactType[] {
        return this.table.filter(e => e.createForm === true).map(e => e.type);
    }

    /**
     * Reports whether invoking this artifact type writes a whole file into the
     * workspace (the Explorer "Create File" flow) instead of inserting at the cursor.
     *
     * Two types write files today: `Template` (filename from the D3
     * extension-precedence chain) and `AIAgentsConfig` (filename seeded from the
     * `target:` frontmatter key, e.g. `CLAUDE.md`). Every other type inserts at
     * the cursor or sends to the terminal.
     *
     * **Derived from `ARTIFACTS.writesFile`, never a type-literal check** — a
     * hardcoded `type === 'Template' || type === 'AIAgentsConfig'` is the
     * enumeration class that silently drifts when a third file-writing type is added.
     *
     * **Single source for the behaviour** — the preview's primary-button label
     * (`Create File` vs `Insert`) and the insert handler's write-vs-paste branch both
     * call this, so they can never disagree. Guarded by `artifact-type-config.test.ts`.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns `true` for `Template` and `AIAgentsConfig`; `false` otherwise.
     * @throws When the type is unknown (via `getEntry`).
     *
     * @example
     * kinds.writesWholeFile('Template');       // → true
     * kinds.writesWholeFile('AIAgentsConfig'); // → true
     * kinds.writesWholeFile('Snippet');        // → false
     */
    writesWholeFile(type: ArtifactType): boolean {
        return this.getEntry(type).writesFile === true;
    }

    /**
     * Answers whether a type can *only* ever insert into the terminal.
     *
     * The narrow question the preview renderer needs: may Insert be hidden when no
     * editor tab is open? A `contexts: ['terminal']` row (only `Command` today)
     * always routes to the terminal — `insertTarget`'s first rule — so
     * gating its button on an editor would make it uninsertable.
     *
     * Deliberately *not* `insertTarget`: that one needs an
     * `InvocationSurface` the renderer does not have, and a both-context type
     * (`AIPrompt`) can still land in an editor, so it must stay gated. Reads
     * `contexts` through `getEntry`, never a second `ARTIFACTS` traversal.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns `true` when `contexts` is exactly `['terminal']`; `false` otherwise.
     * @throws When the type is unknown (via `getEntry`).
     *
     * @example
     * kinds.isTerminalOnly('Command');  // → true
     * kinds.isTerminalOnly('AIPrompt'); // → false — declares both, can land in an editor
     * kinds.isTerminalOnly('Snippet');  // → false
     */
    isTerminalOnly(type: ArtifactType): boolean {
        const { contexts } = this.getEntry(type);
        return contexts.length === 1 && contexts[0] === 'terminal';
    }

    /**
     * Reports whether picking this artifact type opens it in an **editable** view
     * instead of the insert preview (D-11).
     *
     * `Variables` is the only such type today: its files are variable-set
     * definitions the user edits, not payloads inserted at a cursor.
     *
     * **Derived from `ARTIFACTS.opensForEdit`, never a type-literal check** — the
     * same rule `writesWholeFile` follows, for the same reason. A hardcoded
     * `type === 'Variables'` is the enumeration that drifts the moment a second
     * editable type appears.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns `true` when the type opens for edit; `false` when it inserts.
     * @throws When the type is unknown (via `getEntry`).
     *
     * @example
     * kinds.opensForEdit('Variables'); // → true
     * kinds.opensForEdit('Snippet');   // → false
     */
    opensForEdit(type: ArtifactType): boolean {
        return this.getEntry(type).opensForEdit === true;
    }

    /**
     * Returns the types that surface in the main pane's **Open** (browse) list —
     * every type except those that open for edit.
     *
     * The counterpart to `getCreateFormTypes()` for the browse half of the pane,
     * and the gate `resolveBrowseCommandId` checks: a row can never be clickable
     * in that list without also being a valid browse target, because both derive
     * from this one call.
     *
     * Built from `getAllTypes()` minus `opensForEdit`, so a new editable type is a
     * `constants.ts` flag and nothing else — never a second list to maintain here.
     *
     * @returns Array of browsable `ArtifactType` literals, in `ARTIFACTS` order.
     *
     * @example
     * kinds.getBrowseTypes(); // → ['Snippet', 'AIAgentsConfig', 'Command', 'Template', 'AIPrompt']
     */
    getBrowseTypes(): ArtifactType[] {
        return this.getAllTypes().filter(type => !this.opensForEdit(type));
    }

    /**
     * Reports whether a type is restricted to a single code block (D1).
     *
     * Derived from the same `form.multiBlock` flag `canMultiBlock` reads, but
     * **non-throwing**: types with no create form (`Variables`) answer `false`, so
     * navigation code can ask about any parsed file without a try/catch.
     *
     * The picker uses it to route a malformed 2+ block template to the single
     * preview, where the Create File handler surfaces the D1 error.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @returns `true` only when the type declares `form.multiBlock === false`.
     * @throws When the type is unknown (via `getEntry`) — a *missing form* is not an error.
     *
     * @example
     * kinds.forcesSingleBlock('Template');       // → true
     * kinds.forcesSingleBlock('AIAgentsConfig'); // → false
     * kinds.forcesSingleBlock('Variables');      // → false — no form config, no throw
     */
    forcesSingleBlock(type: ArtifactType): boolean {
        return this.getEntry(type).form?.multiBlock === false;
    }

    /**
     * Resolves the artifact type that owns a vault directory name.
     *
     * The directory is the type declaration for files that carry no frontmatter —
     * a real vault `Commands/` file usually starts straight at `## heading`, and
     * the user already declared its kind by filing it there. `ARTIFACTS` treats the
     * directory as authoritative for menus, context keys and command registration;
     * this makes parsing agree with them.
     *
     * @param dirName - Bare directory name as it appears in the vault (e.g. `'Commands'`). Case-insensitive.
     * @returns The owning `ArtifactType`, or `undefined` when no entry claims that directory.
     *
     * @example
     * kinds.getTypeForDir('Commands'); // → 'Command'
     * kinds.getTypeForDir('Whatever'); // → undefined
     */
    getTypeForDir(dirName: string): ArtifactType | undefined {
        const target = dirName.toLowerCase();
        return this.table.find(a => a.dir.toLowerCase() === target)?.type;
    }

    /**
     * Reports whether an artifact type surfaces on a given VS Code context-menu
     * surface. `'all'` in the entry's `contexts` matches every surface.
     *
     * `surface` excludes `'all'` by construction: `'all'` is only ever a
     * *declaration* inside an entry's `contexts` (meaning "every surface"), never
     * a surface a caller can query — so that combination is unrepresentable
     * rather than a silently-false answer.
     *
     * @param type - Canonical `ArtifactType` literal.
     * @param surface - The context-menu surface to test (never `'all'`).
     * @returns `true` when the type's `contexts` includes `surface` or `'all'`.
     * @throws When the type is unknown (via `getEntry`).
     *
     * @example
     * kinds.isInContext('Command', 'terminal'); // → true
     * kinds.isInContext('Variables', 'editor'); // → true (contexts: ['all'])
     */
    isInContext(type: ArtifactType, surface: Exclude<ArtifactContext, 'all'>): boolean {
        const entry = this.getEntry(type);
        return entry.contexts.includes(surface) || entry.contexts.includes('all');
    }

    /**
     * Decides where a delivery writes the text of a type. Three rules:
     * terminal only → the terminal; editor and terminal → the surface that was
     * invoked; anything else, `['all']` included → the editor, never the terminal.
     *
     * The surface comes in as an argument, fixed by the command id that fired:
     * VS Code has no predicate for "the terminal has focus".
     *
     * @param type - Canonical `ArtifactType` literal.
     * @param surface - Which menu the command was invoked from.
     * @returns The surface to write to.
     * @throws When the type is unknown (via `getEntry`).
     *
     * @example
     * kinds.insertTarget('Command', 'editor');     // → 'terminal'
     * kinds.insertTarget('Variables', 'terminal'); // → 'editor'
     * kinds.insertTarget('AIPrompt', 'terminal');  // → 'terminal'
     */
    insertTarget(type: ArtifactType, surface: InvocationSurface): InsertTarget {
        if (this.isTerminalOnly(type)) {
            return 'terminal';
        }
        const { contexts } = this.getEntry(type);
        return contexts.includes('editor') && contexts.includes('terminal') ? surface : 'editor';
    }

    /**
     * Returns the create-form types that surface on a given context-menu surface.
     *
     * A type qualifies iff `entry.createForm === true && kinds.isInContext(entry.type, surface)`.
     * `Variables` has no `createForm`, so it is absent from every surface despite
     * declaring `contexts: ['all']`.
     *
     * @param surface - The context-menu surface to filter by (never `'all'` — see `isInContext`).
     * @returns `ArtifactType` literals in `ARTIFACTS` declaration order.
     *
     * @example
     * kinds.getCreateTypesForSurface('terminal'); // → ['Command', 'AIPrompt']
     * kinds.getCreateTypesForSurface('explorer'); // → ['AIAgentsConfig', 'Template']
     */
    getCreateTypesForSurface(surface: Exclude<ArtifactContext, 'all'>): ArtifactType[] {
        return this.table
            .filter(e => e.createForm === true && this.isInContext(e.type, surface))
            .map(e => e.type);
    }

    /**
     * Returns the types capable of driving a template index (batch scaffolding).
     *
     * A type qualifies iff it surfaces on `'explorer'` (per
     * `getCreateTypesForSurface`) and `writesFile === true` — an index can only
     * scaffold whole-file types, and only from the Explorer.
     *
     * @returns `ArtifactType` literals in `ARTIFACTS` declaration order.
     *
     * @example
     * kinds.getIndexCapableTypes(); // → ['AIAgentsConfig', 'Template']
     */
    getIndexCapableTypes(): ArtifactType[] {
        return this.getCreateTypesForSurface('explorer').filter(t => this.getEntry(t).writesFile === true);
    }

    // ── Commands ─────────────────────────────────────────────────────────────

    /**
     * The id of the create command of a folder. `package.json` holds the same ids.
     *
     * @param dir - The folder of a type.
     * @returns The id.
     * @example
     * KindPresenter.createId('Snippets'); // 'md-artifacts.create.snippets'
     */
    static createId(dir: string): string { return `md-artifacts.create.${dir.toLowerCase()}`; }

    /**
     * The id of the insert command of a folder. `package.json` holds the same ids.
     *
     * @param dir - The folder of a type.
     * @returns The id.
     * @example
     * KindPresenter.insertId('Snippets'); // 'md-artifacts.insert.snippets'
     */
    static insertId(dir: string): string { return `md-artifacts.insert.${dir.toLowerCase()}`; }

    /**
     * The command that creates a note of a type. Takes what a page sent, so it looks the text up and
     * never builds an id of it.
     *
     * @param type - Untrusted text.
     * @returns The id, or `undefined` for a type without a create form and for any other text.
     * @example
     * kinds.createCommand('Variables'); // undefined
     */
    createCommand(type: string): string | undefined {
        const known = this.getCreateFormTypes().find(t => t === type);
        return known && KindPresenter.createId(this.getEntry(known).dir);
    }

    /**
     * The command that lists the notes of a type. Takes what a page sent, as `createCommand` does.
     *
     * @param type - Untrusted text.
     * @returns The id, or `undefined` for a type that the picker does not list and for any other text.
     * @example
     * kinds.browseCommand('Snippet'); // 'md-artifacts.insert.snippets'
     */
    browseCommand(type: string): string | undefined {
        const known = this.getBrowseTypes().find(t => t === type);
        return known && KindPresenter.insertId(this.getEntry(known).dir);
    }

    /**
     * Whether a note is a template index. `index: true` alone is not enough: a run can only write files.
     *
     * @param frontmatter - Of the note.
     * @returns `true` only for a type that writes whole files.
     * @example
     * kinds.isIndex({ artifactType: 'Template', index: true }); // true
     */
    isIndex(frontmatter: Pick<ParsedFrontmatter, 'artifactType' | 'index'>): boolean {
        return frontmatter.index === true && this.writesWholeFile(frontmatter.artifactType);
    }
}
