import * as assert from 'node:assert';
import type * as vscode from 'vscode';
import { getSessionVault, setSessionVault } from '../src/app/bridge.js';
import { MAIN_PANE_KEYS, SettingsStore } from '../src/settings/settings-store.js';
import { DEFAULT_VARS_HEIGHT_FRACTION, PaneLayout } from '../src/shared/pane-layout.js';
import { FakeEngine } from './fake-engine.js';

/**
 * In-memory stand-in for the part of `vscode.workspace` the store uses; records every write.
 *
 * Pattern: Test Double (Fake)
 *
 * @example
 * const workspace = new FakeWorkspace({ 'engine.path': '/bin/mda' });
 */
class FakeWorkspace implements Pick<typeof vscode.workspace, 'getConfiguration'> {
    readonly sections: (string | undefined)[] = [];
    readonly writes: unknown[][] = [];

    constructor(private readonly stored: Record<string, unknown> = {}) {}

    /**
     * @param section - Requested settings section, recorded.
     * @returns A configuration over the stored values.
     * @example
     * workspace.getConfiguration('mdArtifacts').get('engine.path');
     */
    getConfiguration(section?: string): vscode.WorkspaceConfiguration {
        this.sections.push(section);
        return {
            get: <T>(key: string, fallback?: T) => (key in this.stored ? this.stored[key] as T : fallback),
            has: key => key in this.stored,
            inspect: () => undefined,
            update: async (key, value, target) => { this.writes.push([key, value, target]); },
        };
    }
}

suite('session vault', () => {
    let handle: vscode.Disposable;
    setup(() => { handle = new FakeEngine().connect(); });
    teardown(() => handle.dispose());

    test('session vault round trip', () => {
        setSessionVault('/a');
        assert.strictEqual(getSessionVault(), '/a');
        setSessionVault(undefined);
        assert.strictEqual(getSessionVault(), undefined);
    });
});

suite('SettingsStore', () => {
    const GLOBAL = 1; // vscode.ConfigurationTarget.Global
    const [STEPS, FRACTION] = MAIN_PANE_KEYS;
    const store = (workspace: FakeWorkspace) => new SettingsStore(new PaneLayout(), workspace);

    test('set writes nothing for a foreign key or a value that is no finite number', async () => {
        const workspace = new FakeWorkspace();
        const refused: [unknown, unknown][] = [
            ['engine.path', 5], [STEPS, NaN], [STEPS, Infinity], [STEPS, '5'], [undefined, 5],
            // `vaultPath` is the damaging one: the webview could repoint the vault.
            ...['vaultPath', 'features.snippets', 'defaultEnvironment', 'mainPane', '', null, 42, {}, [], Symbol('x')].map((key): [unknown, unknown] => [key, 5]),
        ];
        for (const [key, value] of refused) {
            assert.strictEqual(await store(workspace).set(key, value), false);
        }
        assert.deepStrictEqual(workspace.writes, []);
    });

    test('set writes a pane setting globally, in the mdArtifacts section', async () => {
        const workspace = new FakeWorkspace();
        assert.strictEqual(await store(workspace).set(STEPS, 5), true);
        assert.deepStrictEqual(workspace.writes, [[STEPS, 5, GLOBAL]]);
        assert.deepStrictEqual(workspace.sections, ['mdArtifacts']);
    });

    test('reset removes both pane overrides', async () => {
        const workspace = new FakeWorkspace();
        await store(workspace).reset();
        assert.deepStrictEqual(workspace.writes, [[STEPS, undefined, GLOBAL], [FRACTION, undefined, GLOBAL]]);
    });

    test('setVariablesHeightFraction clamps what it writes', async () => {
        const workspace = new FakeWorkspace();
        await store(workspace).setVariablesHeightFraction(0.28);
        await store(workspace).setVariablesHeightFraction('9');
        assert.deepStrictEqual(workspace.writes,
            [[FRACTION, 0.28, GLOBAL], [FRACTION, DEFAULT_VARS_HEIGHT_FRACTION, GLOBAL]]);
    });

    test('pane settings are read through the PaneLayout limits', () => {
        const bad = store(new FakeWorkspace({ [FRACTION]: '9', [STEPS]: -2 }));
        assert.strictEqual(bad.variablesHeightFraction(), DEFAULT_VARS_HEIGHT_FRACTION);
        assert.strictEqual(bad.previewWidthSteps(), 0);
        assert.strictEqual(store(new FakeWorkspace()).previewWidthSteps(), 3);
        assert.strictEqual(store(new FakeWorkspace({ [FRACTION]: 0.25 })).variablesHeightFraction(), 0.25);
    });

    test('engine path is trimmed and the debug level narrowed', () => {
        const set = store(new FakeWorkspace({ 'engine.path': ' /bin/mda ', 'engine.debug': 'trace' }));
        assert.strictEqual(set.enginePath(), '/bin/mda');
        assert.strictEqual(set.engineDebug(), 'trace');
        const unset = store(new FakeWorkspace({ 'engine.debug': '--evil' }));
        assert.strictEqual(unset.enginePath(), '');
        assert.strictEqual(unset.engineDebug(), 'off');
    });
});
