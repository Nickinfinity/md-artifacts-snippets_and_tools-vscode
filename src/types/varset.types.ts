import type { SubsetRef } from './engine.types.js';
import type { ParsedArtifactFile, ParsedVar } from './parsed-artifact.types.js';

/**
 * One independently-applicable variable set extracted from a `ParsedArtifactFile`.
 *
 * For multi-block files, one `VarSubSet` is produced per `## Heading` block.
 * For single-block files, one `VarSubSet` wraps the file's top-level `vars`.
 *
 * @example
 * {
 *   heading:    'Local Development',
 *   vars:       [{ name: 'VK-API_URL', defaultValue: 'http://localhost:3000' }],
 *   sourceFile: <ParsedArtifactFile>,
 * }
 */
export interface VarSubSet {
    /** Display heading — block heading or, for single-block files, the parent file title/fileName. */
    heading: string;
    /** Variables this sub-set defines. */
    vars: ParsedVar[];
    /** Back-reference to the parsed file the sub-set was extracted from. */
    sourceFile: ParsedArtifactFile;
}

/**
 * One row in an `ApplyResult.changes` array — describes the per-var transition
 * produced by applying a variable set on top of the user's current input values.
 */
export interface ApplyChange {
    /** Full var name (e.g. `'VK-host'`). */
    name: string;
    /** Value before apply (`''` when the var was not set). */
    before: string;
    /** Value after apply (`''` when no incoming value was provided). */
    after: string;
    /**
     * - `'filled'`     — old value was empty; set provided a value (incl. empty string).
     * - `'overridden'` — old value was non-empty; set replaced it.
     * - `'kept'`       — set did not provide this var; old value preserved.
     */
    action: 'filled' | 'overridden' | 'kept';
}

/**
 * Result of applying a variable set — merged values plus per-var change log.
 */
export interface ApplyResult {
    /** Final merged value map, keyed by full var name. */
    values: Record<string, string>;
    /** One entry per var in the union of `current` and `set` keys. */
    changes: ApplyChange[];
}

/**
 * What the apply diff shows: the rows and the heading of the set.
 *
 * DTO.
 *
 * @example
 * const diff: VarSetDiff = { changes: [], subSetName: 'Dev' };
 */
export interface VarSetDiff {
    readonly changes: readonly ApplyChange[];
    readonly subSetName: string;
}

/**
 * The variable-set creation form's payload — what the webview form holds, and
 * what crosses the `postMessage` boundary back to the extension.
 *
 * Lives here rather than beside either half of the form on purpose: the
 * renderer/panel and the slug/validation/adapter service are built
 * independently and both need this shape, so neither may own it.
 *
 * **Untrusted on the inbound path.** A payload arriving from the webview is
 * shape-guarded before use — `pairs` entries carry user-typed variable *names*
 * as well as values, so the shape is guarded (rejected, never sanitised) before
 * use; the engine refuses names and values it cannot write.
 *
 * @example
 * const payload: VarSetFormPayload = {
 *     title:       'Local Dev',
 *     description: 'Dev machine settings',
 *     tags:        ['api', 'dev'],
 *     pairs:       [['VK-host', 'localhost']],
 * };
 */
export interface VarSetFormPayload {
    /** Set title — slugged into `Variables/<slug>.md`, and emitted as `title:`. */
    title: string;
    /** Optional prose context; `''` when the user left it blank. */
    description: string;
    /** Tags carried over from the artifact the values were captured from. */
    tags: string[];
    /** Editable `[name, value]` rows, in display order. */
    pairs: [string, string][];
}

/**
 * A parsed Variables file, shaped for the var-set form's **edit** mode.
 *
 * Groups every `[name, value]` pair under the sub-set heading it belongs to, so
 * one rendered `<table class="vars-table">` corresponds to one entry here. The
 * heading-less file shape (`blocks.length === 0`) yields a single entry whose
 * `heading` is `''` — a file that had no `## ` heading must never gain one.
 *
 * `env` is **file-level** frontmatter (Q-B): carried through the edit round trip
 * untouched and re-emitted unchanged, never rendered as an input. It is here
 * only so a Save cannot silently drop it.
 *
 * @example
 * const payload: VarsEditPayload = {
 *     title:       'Bundles',
 *     description: 'Per-environment settings',
 *     tags:        ['api'],
 *     env:         'production',
 *     subSets:     [{ heading: 'Dev', pairs: [['VK-host', 'localhost']] }],
 * };
 */
export interface VarsEditPayload {
    /** Set title — emitted as `title:`; the file's own path is the write target. */
    title: string;
    /** Optional prose context; `''` when the user left it blank. */
    description: string;
    /** Tags carried from the edited file's frontmatter. */
    tags: string[];
    /** File-level `env:` frontmatter, carried verbatim so a Save cannot drop it. */
    env?: string;
    /**
     * One entry per sub-set, in rendered order; `heading` is `''` when the
     * source had none. `description` is the prose between a `## ` heading and
     * its fence — carried so a Save cannot drop it (absent ≡ `''`).
     */
    subSets: { heading: string; description?: string; pairs: [string, string][] }[];
}

/**
 * What the edit-mode webview actually posts back — **not** {@link VarsEditPayload}.
 *
 * Headings ride the wire (one per sub-set) because the form can rename and
 * delete sub-sets — only the webview knows which name now belongs to which
 * rows. `env` is absent: it is never rendered, so the panel re-attaches it
 * from the payload it was opened with.
 *
 * `pairs` is grouped one entry per rendered sub-set, index-aligned to
 * `VarsEditPayload.subSets`. Edit mode **always** posts this grouped shape, even
 * for a single sub-set; create mode keeps posting a flat `[string, string][]`.
 *
 * @example
 * const wire: VarsEditWirePayload = {
 *     title:       'Bundles',
 *     description: '',
 *     tags:        ['api'],
 *     pairs:       [[['VK-host', 'localhost']], [['VK-host', 'prod.example']]],
 * };
 */
export interface VarsEditWirePayload {
    /** Set title, as typed in the form. */
    title: string;
    /** Optional prose context; `''` when the user left it blank. */
    description: string;
    /** Tags, as edited in the form. */
    tags: string[];
    /** Rows grouped per sub-set, index-aligned to the rendered `.vars-table` order. */
    pairs: [string, string][][];
    /**
     * Every sub-set's current heading, index-aligned to `pairs` — `''` for an
     * unnamed one. Authoritative when present; absent only from older clients,
     * in which case the panel keeps the file's headings by index.
     */
    headings?: string[];
    /**
     * Every sub-set's description, index-aligned to `pairs`. Authoritative when
     * present; absent only from older clients, in which case the panel keeps
     * the file's descriptions by index.
     */
    descriptions?: string[];
}

/**
 * Which variable set to apply: display label, vault-relative file path, and the
 * engine's sub-set ref (absent for a flat file, whose label is the file title).
 *
 * Value Object.
 *
 * @example
 * const ref: VarSetRef = { label: 'Dev', path: 'Variables/a.md', subset: { index: 0, heading: 'Dev' } };
 */
export interface VarSetRef {
    readonly label: string;
    readonly path: string;
    readonly subset?: SubsetRef;
}

/**
 * What a live preview offers the Variables pane, so the pane can drive
 * variable-set actions (Apply / Save as set) without importing the preview
 * module directly — `src/types/` stays `vscode`-free by rule, and the two
 * surfaces must not couple to one another's internals.
 *
 * Pattern: Command (receiver)
 *
 * @example
 * const target: PreviewVarTarget = {
 *     applyVarSet: ref => controller.applyVarSet(ref),
 *     currentValues: () => controller.snapshotValues(),
 *     saveAsSet: values => controller.handleSaveAsVarSet({ values }),
 * };
 */
export interface PreviewVarTarget {
    /**
     * Applies a sub-set's values to the preview's inputs, showing the diff step.
     *
     * @param ref - The set to apply; the engine computes the diff.
     * @returns Nothing; the preview renders the diff itself.
     * @example
     * target.applyVarSet({ label: 'Staging', path: 'Variables/staging.md' });
     */
    applyVarSet(ref: VarSetRef): void;

    /**
     * The values currently typed into the preview, for "save these as a set".
     *
     * @returns A map of variable name to its current input value.
     * @example
     * const values = target.currentValues(); // { 'VK-host': 'localhost' }
     */
    currentValues(): Record<string, string>;

    /**
     * Saves the given values as a new variable set, carrying the active
     * artifact's tags.
     *
     * @param values - The values to persist, keyed by variable name.
     * @returns A promise that resolves once the set has been written.
     * @example
     * await target.saveAsSet({ 'VK-host': 'localhost' });
     */
    saveAsSet(values: Record<string, string>): Promise<void>;
}
