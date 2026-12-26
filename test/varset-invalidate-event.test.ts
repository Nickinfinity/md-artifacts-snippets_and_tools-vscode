import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { SessionVault } from 'md-artifacts-client-lib-ts/core';
import { VariablesFeature } from 'md-artifacts-client-lib-ts/features/variables';
import { VaultPlaces } from '../src/shared/vault-places.js';
import { VariableMapper } from '../src/shared/variable-mapper.js';
import { VarSetMapper } from '../src/variables/var-set-mapper.js';
import { VariablesStore } from '../src/variables/variables-store.js';
import { FakeEngine } from './fake-engine.js';

/**
 * `VariablesStore` must announce `invalidate()` through `onChange`, so the Variables pane re-renders
 * instead of going stale; a change of the vault's files invalidates it.
 */
suite('VariablesStore.onChange', () => {
    let changes: vscode.EventEmitter<void>;
    let store: VariablesStore;
    let fired: number;

    setup(() => {
        const fake = new FakeEngine();
        fake.on('vars.list', () => ({ result: { files: [{ path: 'Variables/dev.md', name: 'dev', shape: 'blank', subsets: [] }] } }));
        const vault = new SessionVault();
        vault.select('/v');
        changes = new vscode.EventEmitter<void>();
        store = new VariablesStore(
            new VariablesFeature().create(fake), { onChange: changes.event },
            new VaultPlaces(vault, { write: () => undefined }), vault, new VarSetMapper(new VariableMapper()),
        );
        fired = 0;
        store.onChange(() => { fired++; });
    });
    teardown(() => { store.dispose(); changes.dispose(); });

    test('invalidate() fires once and re-reads', async () => {
        const first = await store.files();
        store.invalidate();
        assert.strictEqual(fired, 1);
        const second = await store.files();
        assert.strictEqual(second.length, 1);
        assert.notStrictEqual(second[0], first[0]);
    });

    test('a change of the vault files invalidates', async () => {
        const first = await store.files();
        changes.fire();
        assert.strictEqual(fired, 1);
        assert.notStrictEqual((await store.files())[0], first[0]);
    });

    test('dispose() ends the subscription to the watcher', () => {
        store.dispose();
        changes.fire();
        assert.strictEqual(fired, 0);
    });
});
