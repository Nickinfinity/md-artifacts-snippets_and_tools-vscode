import * as vscode from 'vscode';
import type { PaneLayout } from '../shared/pane-layout.js';

/** VS Code settings section of this extension. */
const CONFIG_SECTION = 'mdArtifacts';

/** Manifest default for `mainPane.previewWidthSteps` — mirrored in `package.json`. */
const DEFAULT_PREVIEW_WIDTH_STEPS = 3;

/**
 * The only settings keys a webview may write (without the `mdArtifacts.` prefix):
 * any other key is refused by {@link SettingsStore.set}.
 */
export const MAIN_PANE_KEYS = [
    'mainPane.previewWidthSteps',
    'mainPane.variablesHeightFraction',
] as const;

/** One of the settings keys {@link SettingsStore.set} writes. */
export type MainPaneKey = (typeof MAIN_PANE_KEYS)[number];

/**
 * Reads and writes the `mdArtifacts` settings. Stored values and webview input
 * are both untrusted: reads are narrowed, writes are guarded. Every write is
 * global, so a choice follows the user across windows.
 *
 * Pattern: Repository
 *
 * @example
 * const settings = new SettingsStore(new PaneLayout(), vscode.workspace);
 */
export class SettingsStore {
    /**
     * @param layout    - Limits of both pane settings.
     * @param workspace - The configuration source of VS Code.
     * @example
     * new SettingsStore(layout, vscode.workspace);
     */
    constructor(
        private readonly layout: PaneLayout,
        private readonly workspace: Pick<typeof vscode.workspace, 'getConfiguration'>,
    ) {}

    /**
     * @returns How far the main pane widens for a preview, a whole number `>= 0`; `0` disables it.
     * @example
     * settings.previewWidthSteps(); // 3
     */
    previewWidthSteps(): number {
        return this.layout.steps(this.config().get<number>('mainPane.previewWidthSteps', DEFAULT_PREVIEW_WIDTH_STEPS));
    }

    /**
     * @returns The variables-section height as a fraction of the pane, within the limits.
     * @example
     * settings.variablesHeightFraction(); // 0.1666…
     */
    variablesHeightFraction(): number {
        return this.layout.heightFraction(this.config().get<number>('mainPane.variablesHeightFraction'));
    }

    /**
     * Validating the path (absolute, executable) is the engine locator's job.
     *
     * @returns The trimmed `engine.path`, or `''` when unset.
     * @example
     * settings.enginePath(); // '/usr/local/bin/mda'
     */
    enginePath(): string {
        return this.config().get<string>('engine.path', '').trim();
    }

    /**
     * A hand-edited value outside the enum must not reach the engine's argv.
     *
     * @returns `'off'`, `'debug'` or `'trace'`.
     * @example
     * settings.engineDebug(); // 'off'
     */
    engineDebug(): 'off' | 'debug' | 'trace' {
        const level = this.config().get<string>('engine.debug', 'off');
        return level === 'debug' || level === 'trace' ? level : 'off';
    }

    /**
     * Writes a pane setting named by a webview message.
     *
     * @param key   - Untrusted; must be one of {@link MAIN_PANE_KEYS}.
     * @param value - Untrusted; must be a finite number.
     * @returns `false`, with nothing written, when either is refused.
     * @example
     * await settings.set('mainPane.previewWidthSteps', 5); // true
     * await settings.set('engine.path', 5);                // false
     */
    async set(key: unknown, value: unknown): Promise<boolean> {
        if (!this.isMainPaneKey(key) || typeof value !== 'number' || !Number.isFinite(value)) { return false; }
        await this.write(key, value);
        return true;
    }

    /**
     * Removes both pane overrides. Writing the current default instead would pin
     * it if the shipped default ever changed.
     *
     * @returns Resolves once both keys are cleared.
     * @example
     * await settings.reset();
     */
    async reset(): Promise<void> {
        for (const key of MAIN_PANE_KEYS) {
            await this.write(key, undefined);
        }
    }

    /**
     * Stores the height the user dragged to. Unlike {@link SettingsStore.set},
     * an out-of-limits value becomes the default.
     *
     * @param fraction - Untrusted value from the drag handle.
     * @returns Resolves once the setting is stored.
     * @example
     * await settings.setVariablesHeightFraction(0.28);
     */
    async setVariablesHeightFraction(fraction: unknown): Promise<void> {
        await this.write('mainPane.variablesHeightFraction', this.layout.heightFraction(fraction));
    }

    /**
     * @returns A fresh view of the section; VS Code snapshots it per call.
     * @example
     * this.config().get('engine.path');
     */
    private config(): vscode.WorkspaceConfiguration {
        return this.workspace.getConfiguration(CONFIG_SECTION);
    }

    /**
     * @param key   - A pane key.
     * @param value - The value, or `undefined` to remove the override.
     * @returns Resolves once stored.
     * @example
     * await this.write('mainPane.previewWidthSteps', undefined);
     */
    private async write(key: MainPaneKey, value: number | undefined): Promise<void> {
        await this.config().update(key, value, vscode.ConfigurationTarget.Global);
    }

    /**
     * @param raw - Candidate key.
     * @returns Whether this store may write it on behalf of a webview.
     * @example
     * this.isMainPaneKey('vaultPath'); // false
     */
    private isMainPaneKey(raw: unknown): raw is MainPaneKey {
        return (MAIN_PANE_KEYS as readonly unknown[]).includes(raw);
    }
}
