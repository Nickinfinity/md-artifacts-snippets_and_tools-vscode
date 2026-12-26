import type { TypesGateway, TypeStatus } from 'md-artifacts-client-lib-ts/core';
import type { CommandRunner } from '../ports/command-runner.js';
import type { KindPresenter } from './kind-presenter.js';

/** Prefix of every context key: the settings namespace of the extension. */
const PREFIX = 'md-artifacts';

/**
 * Turns the type rows and the view states into the context keys that the `when`
 * clauses of `package.json` read. The only caller of `setContext`.
 *
 * Pattern: Adapter (engine rows and view states to `when` keys)
 *
 * @example
 * const keys = new ContextKeys(client.types, commands, kinds);
 */
export class ContextKeys {
    /**
     * @param types - Which types the vault uses.
     * @param commands - Runs `setContext`.
     * @param kinds - The types and their folders.
     * @example
     * new ContextKeys(client.types, commands, kinds);
     */
    constructor(
        private readonly types: TypesGateway,
        private readonly commands: CommandRunner,
        private readonly kinds: KindPresenter,
    ) {}

    /**
     * Names the key that says a type is in use.
     *
     * @param dir - The type's folder name, such as `Snippets`.
     * @returns `md-artifacts.<dir in lower case>Active`.
     * @example
     * ContextKeys.typeKey('Snippets'); // → 'md-artifacts.snippetsActive'
     */
    static typeKey(dir: string): string {
        return `${PREFIX}.${dir.toLowerCase()}Active`;
    }

    /**
     * Asks which types are in use and sets `vaultConfigured` and every type key.
     * A background read: no vault or no engine sets them all to false, silently.
     *
     * @returns Nothing.
     * @example
     * await keys.refresh();
     */
    async refresh(): Promise<void> {
        let rows: readonly TypeStatus[] | null = null;
        try {
            rows = await this.types.list();
        } catch {
            // `list` is refused exactly when no vault can be read.
        }
        const active = new Set((rows ?? []).filter(row => row.enabled && row.dirExists).map(row => row.type));
        await this.set('vaultConfigured', rows !== null);
        for (const type of this.kinds.getAllTypes()) {
            await this.commands.run('setContext', ContextKeys.typeKey(this.kinds.getEntry(type).dir), active.has(type));
        }
    }

    /**
     * Says whether a preview is open.
     *
     * @param active - The new state.
     * @returns Nothing.
     * @example
     * await keys.setPreviewActive(true);
     */
    setPreviewActive(active: boolean): Promise<void> {
        return this.set('previewActive', active);
    }

    /**
     * Says whether the Variables pane is filtered.
     *
     * @param active - The new state.
     * @returns Nothing.
     * @example
     * await keys.setVariablesFiltered(false);
     */
    setVariablesFiltered(active: boolean): Promise<void> {
        return this.set('variablesFiltered', active);
    }

    /**
     * Sets one key of the extension.
     *
     * @param name - The key without the prefix.
     * @param value - Its value.
     * @returns Nothing.
     * @example
     * await this.set('previewActive', false);
     */
    private async set(name: string, value: boolean): Promise<void> {
        await this.commands.run('setContext', `${PREFIX}.${name}`, value);
    }
}
