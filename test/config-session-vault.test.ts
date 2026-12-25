import * as assert from 'node:assert';
import { getVaultPath } from '../src/services/config.service.js';
import { getSessionVault, setSessionVault } from '../src/services/vault-watch.service.js';

suite('config.service — session vault', () => {
    teardown(() => setSessionVault(undefined));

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
