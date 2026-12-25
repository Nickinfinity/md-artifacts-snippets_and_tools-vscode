import * as assert from 'node:assert';
import type * as vscode from 'vscode';
import { getVaultPath } from '../src/services/config.service.js';
import { getSessionVault, setSessionVault } from '../src/app/bridge.js';
import { FakeEngine } from './fake-engine.js';

suite('config.service — session vault', () => {
    let handle: vscode.Disposable;
    setup(() => { handle = new FakeEngine().connect(); });
    teardown(() => handle.dispose());

    test('session vault round trip', () => {
        setSessionVault('/a');
        assert.strictEqual(getSessionVault(), '/a');
        setSessionVault(undefined);
        assert.strictEqual(getSessionVault(), undefined);
    });

    test('getVaultPath reads the session vault', () => {
        setSessionVault('/new');
        assert.strictEqual(getVaultPath(), '/new');
        setSessionVault(undefined);
        assert.strictEqual(getVaultPath(), '');
    });
});
