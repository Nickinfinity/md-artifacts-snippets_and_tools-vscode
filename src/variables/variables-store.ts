import * as vscode from 'vscode';
import type { SessionVault } from 'md-artifacts-client-lib-ts/core';
import type { VariablesGateway } from 'md-artifacts-client-lib-ts/features/variables';
import type { VaultWatcher } from 'md-artifacts-client-lib-ts/vscode';
import type { VaultPlaces } from '../shared/vault-places.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { VarSetMapper } from './var-set-mapper.js';

/**
 * The variables files of the selected vault, listed once and cached until the vault's files change.
 *
 * Pattern: Repository, Observer (subject)
 *
 * @example
 * const store = new VariablesStore(gateway, watcher, places, session, new VarSetMapper(new VariableMapper()));
 */
export class VariablesStore implements vscode.Disposable {
    private cache = new Map<string, ParsedArtifactFile[]>();
    private readonly emitter = new vscode.EventEmitter<void>();
    /** Fires on every {@link invalidate}, so a view renders again. */
    readonly onChange: vscode.Event<void> = this.emitter.event;
    private readonly watching: vscode.Disposable;

    /**
     * @param gateway - Lists the files.
     * @param watcher - Tells that files of the vault changed.
     * @param places - Turns listed paths into places.
     * @param vault - The vault in use; keys the cache.
     * @param mapper - Turns a listed file into a parsed one.
     * @example
     * new VariablesStore(gateway, watcher, places, session, new VarSetMapper(new VariableMapper()));
     */
    constructor(
        private readonly gateway: VariablesGateway,
        watcher: Pick<VaultWatcher, 'onChange'>,
        private readonly places: VaultPlaces,
        private readonly vault: Pick<SessionVault, 'path'>,
        private readonly mapper: VarSetMapper,
    ) {
        this.watching = watcher.onChange(() => this.invalidate());
    }

    /**
     * The readable variables files. A file with an error, in itself or in one of its sets, is left
     * out. Never rejects: no vault, a failed listing or a vault switched meanwhile give `[]`, which
     * is not cached.
     *
     * @returns The files; the same array until {@link invalidate}.
     * @example
     * const files = await store.files();
     */
    async files(): Promise<ParsedArtifactFile[]> {
        const root = this.vault.path;
        if (root === undefined) { return []; }
        // Held, so a reply that was invalidated on its way lands in the dropped cache.
        const cache = this.cache;
        const cached = cache.get(root);
        if (cached) { return cached; }
        try {
            const rows = await this.gateway.list();
            // The watcher reports a new vault late, and `places` uses the vault of now.
            if (this.vault.path !== root) { return []; }
            const good = rows.filter(f => f.error === undefined && f.sets.every(s => s.error === undefined));
            const files = this.places.places(good).map(({ row, place }) => this.mapper.toParsed(row, place));
            cache.set(root, files);
            return files;
        } catch {
            // A background read: one passing failure must not leave the pane empty.
            return [];
        }
    }

    /**
     * Drops the cache and tells the listeners.
     *
     * @example
     * store.invalidate();
     */
    invalidate(): void {
        this.cache = new Map();
        this.emitter.fire();
    }

    /**
     * Ends the subscription to the watcher and to this store.
     *
     * @example
     * store.dispose();
     */
    dispose(): void {
        this.watching.dispose();
        this.emitter.dispose();
    }
}
