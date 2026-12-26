import * as vscode from 'vscode';
import { EngineRequestError, type ErrorReporter, type GuardedWrite, type SessionVault } from 'md-artifacts-client-lib-ts/core';
import type { AppliedSet, VariablesGateway } from 'md-artifacts-client-lib-ts/features/variables';
import type { Notifier } from 'md-artifacts-client-lib-ts/vscode';
import { VariablesSnapshot } from '../delivery/variables-snapshot.js';
import type { HtmlPart } from '../shared/html-part.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { ApplyResult, VarSetDiff, VarSetFormPayload, VarSetRef } from '../types/varset.types.js';
import type { VariablesStore } from '../variables/variables-store.js';

/**
 * What the panel needs of the preview it serves.
 *
 * Pattern: Mediator (colleague)
 *
 * @example
 * const preview: VarSetPreview = { getCurrentArtifact, postMessage, rememberAppliedSet };
 */
export interface VarSetPreview {
    /**
     * The artifact on screen.
     *
     * @returns It, or `undefined` between two.
     * @example
     * preview.getCurrentArtifact()?.frontmatter.tags;
     */
    getCurrentArtifact(): ParsedArtifactFile | undefined;

    /**
     * Posts to the page of the preview.
     *
     * @param msg - The message.
     * @example
     * preview.postMessage({ command: 'varSetCancelled' });
     */
    postMessage(msg: Record<string, unknown>): void;

    /**
     * Keeps which set filled which variables, so the badge survives a new render.
     *
     * @param subSetName - Heading of the set.
     * @param varNames - The variables it changed.
     * @example
     * preview.rememberAppliedSet('Dev', ['VK-host']);
     */
    rememberAppliedSet(subSetName: string, varNames: string[]): void;
}

/**
 * Opens the form that names a new variable set.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * const form: VarSetFormOpener = { open: (values, tags, write) => { … } };
 */
export interface VarSetFormOpener {
    /**
     * Opens the form in create mode.
     *
     * @param values - The non-empty values, by variable name.
     * @param tags - The tags of the artifact.
     * @param write - Saves the form; `false` keeps it open.
     * @example
     * form.open({ 'VK-host': 'localhost' }, ['api'], payload => panel.save(payload));
     */
    open(values: Record<string, string>, tags: string[], write: (payload: VarSetFormPayload) => Promise<boolean>): void;
}

/**
 * The collaborators of {@link VarSetPanel}.
 *
 * DTO.
 *
 * @example
 * new VarSetPanel({ variables, store, writes, errors, notifier, vault, diff, form, preview });
 */
export interface VarSetPanelParts {
    readonly variables: VariablesGateway;
    readonly store: Pick<VariablesStore, 'invalidate'>;
    readonly writes: GuardedWrite;
    readonly errors: ErrorReporter;
    readonly notifier: Pick<Notifier, 'error' | 'info'>;
    readonly vault: Pick<SessionVault, 'path'>;
    readonly diff: HtmlPart<VarSetDiff>;
    readonly form: VarSetFormOpener;
    readonly preview: VarSetPreview;
}

/**
 * The variable sets of one preview: apply (diff, then confirm or cancel) and save as a new set.
 *
 * Pattern: Mediator
 *
 * @example
 * await new VarSetPanel(parts).showDiffFor({ label: 'Dev', path: 'Variables/dev.md' }, { 'VK-host': '' });
 */
export class VarSetPanel {

    /** The apply that waits for confirm or cancel. */
    private pending: { heading: string; result: ApplyResult } | undefined;

    /**
     * Takes the collaborators.
     *
     * @param parts - See {@link VarSetPanelParts}.
     * @example
     * new VarSetPanel(parts);
     */
    constructor(private readonly parts: VarSetPanelParts) {}

    /**
     * Asks the engine for the apply diff and posts it. A failed apply is shown and leaves nothing
     * to confirm.
     *
     * @param ref - The set to apply.
     * @param currentValues - The values of the preview's inputs.
     * @returns Resolves once the diff is posted, or the failure reported.
     * @throws Whatever is no `EngineRequestError`.
     * @example
     * await panel.showDiffFor({ label: 'Dev', path: 'Variables/dev.md' }, { 'VK-host': '' });
     */
    async showDiffFor(ref: VarSetRef, currentValues: Record<string, string>): Promise<void> {
        this.pending = undefined;
        let applied: AppliedSet;
        try {
            applied = await this.parts.variables.apply(ref.path, ref.subset, currentValues);
        } catch (error) {
            if (!(error instanceof EngineRequestError)) { throw error; }
            this.parts.errors.report(error);
            return;
        }
        const result = this.textsOf(applied);
        this.pending = { heading: ref.label, result };
        this.parts.preview.postMessage({
            command:    'showVarSetDiff',
            html:       this.parts.diff.html({ changes: result.changes, subSetName: ref.label }),
            subSetName: ref.label,
        });
    }

    /**
     * Pushes the merged values of the pending apply to the page.
     *
     * @example
     * panel.handleConfirmApply();
     */
    handleConfirmApply(): void {
        const pending = this.pending;
        if (!pending) { return; }
        const varNames = pending.result.changes
            .filter(c => c.action === 'filled' || c.action === 'overridden')
            .map(c => c.name);
        this.parts.preview.rememberAppliedSet(pending.heading, varNames);
        this.parts.preview.postMessage({
            command:    'varSetApplied',
            values:     pending.result.values,
            subSetName: pending.heading,
            varNames,
        });
        this.pending = undefined;
    }

    /**
     * Drops the pending apply; the page shows the inputs again.
     *
     * @example
     * panel.handleCancelApply();
     */
    handleCancelApply(): void {
        this.pending = undefined;
        this.parts.preview.postMessage({ command: 'varSetCancelled' });
    }

    /**
     * Opens the form for a new set with the typed values.
     *
     * @param msg - Page message; `values` maps variable names to inputs.
     * @returns Resolves once the form is open, or the user was told why not.
     * @example
     * await panel.handleSaveAsVarSet({ values: { 'VK-host': 'localhost' } });
     */
    async handleSaveAsVarSet(msg: Record<string, unknown>): Promise<void> {
        const artifact = this.parts.preview.getCurrentArtifact();
        if (!artifact) { return; }
        // Only the form's seed is filtered: a row the user blanks in the form is saved as empty.
        const nonEmpty = Object.entries(new VariablesSnapshot(msg.values).typed()).filter(([, v]) => v.length > 0);
        if (nonEmpty.length === 0) {
            void this.parts.notifier.info(vscode.l10n.t('No values to save — fill at least one variable first.'));
            return;
        }
        if (this.parts.vault.path === undefined) {
            void this.parts.notifier.error(vscode.l10n.t('Variables directory is not configured. Open the Settings panel to enable it.'));
            return;
        }
        this.parts.form.open(Object.fromEntries(nonEmpty), artifact.frontmatter.tags ?? [], payload => this.save(payload));
    }

    /**
     * Saves a form as a new file under `Variables/` and reloads the listing. A file of that name is
     * reported, never overwritten.
     *
     * @param payload - The validated form.
     * @returns `true` when written; `false` keeps the form open.
     * @example
     * if (await panel.save(payload)) { close(); }
     */
    async save(payload: VarSetFormPayload): Promise<boolean> {
        const title = payload.title.trim();
        const { written } = await this.parts.writes.run(() => this.parts.variables.saveValues({
            title, description: payload.description.trim(), tags: payload.tags, values: Object.fromEntries(payload.pairs),
        }), () => undefined);  // the reload does nothing: it makes a `file.conflict` ask
        if (!written) { return false; }
        // Without this the new set is absent from the Variables tree until the window reloads.
        this.parts.store.invalidate();
        void this.parts.notifier.info(vscode.l10n.t('Variable set saved: {0}', title));
        return true;
    }

    /**
     * The texts of an apply (VSX-268): a change or value that is no text is left out, and an old
     * value that is none shows as empty.
     *
     * @param applied - What the engine would change.
     * @returns What the page can show.
     * @example
     * this.textsOf({ values: {}, changes: [] });
     */
    private textsOf({ changes, values }: AppliedSet): ApplyResult {
        return {
            changes: changes.flatMap(({ name, action, before, after }) =>
                typeof after === 'string' ? [{ name, action, after, before: typeof before === 'string' ? before : '' }] : []),
            values: Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => typeof e[1] === 'string')),
        };
    }
}
