import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { SessionVault } from 'md-artifacts-client-lib-ts/core';
import { VariablesFeature } from 'md-artifacts-client-lib-ts/features/variables';
import { VaultPlaces } from '../src/shared/vault-places.js';
import { VariableMapper } from '../src/shared/variable-mapper.js';
import { VarSetMapper } from '../src/variables/var-set-mapper.js';
import { VariablesStore } from '../src/variables/variables-store.js';
import type { Subset, VarsFile } from '../src/types/engine.types.js';
import { FakeEngine } from './fake-engine.js';

/**
 * `VariablesStore` over the package's gateway and the fake engine: `files` is one `vars.list`,
 * mapped to the parsed shape, cached per vault until the vault's files change.
 */

/**
 * A store with its vault, watcher and scripted engine.
 *
 * Pattern: Object Mother (test fixture)
 *
 * @example
 * const rig = new StoreRig(); rig.listing = [StoreRig.file('dev', [StoreRig.subset('Dev')])];
 */
class StoreRig {
    listing: VarsFile[] = [];
    readonly logged: string[] = [];
    readonly fake = new FakeEngine().on('vars.list', () => ({ result: { files: this.listing } }));
    readonly vault = new SessionVault();
    readonly changes = new vscode.EventEmitter<void>();
    readonly store = new VariablesStore(
        new VariablesFeature().create(this.fake), { onChange: this.changes.event },
        new VaultPlaces(this.vault, { write: line => { this.logged.push(line); } }), this.vault, new VarSetMapper(new VariableMapper()),
    );

    /**
     * Selects `/v`.
     *
     * @example
     * new StoreRig();
     */
    constructor() { this.vault.select('/v'); }

    /**
     * How often the engine was asked.
     *
     * @returns The number of `vars.list` requests.
     * @example
     * rig.requests; // 1
     */
    get requests(): number { return this.fake.received.filter(r => r.method === 'vars.list').length; }

    /**
     * A sub-set with one variable.
     *
     * @param heading - Sub-set heading.
     * @param extra - Fields merged over the defaults.
     * @returns A `Subset`.
     * @example
     * StoreRig.subset('Dev');
     */
    static subset(heading: string, extra: Partial<Subset> = {}): Subset {
        return { index: 0, heading, description: '', vars: [{ name: 'VK-a', defaultValue: heading }], ...extra };
    }

    /**
     * A `sets` listing entry.
     *
     * @param name - File name stem.
     * @param subs - Its sub-sets.
     * @param extra - Fields merged over the defaults.
     * @returns A `VarsFile`.
     * @example
     * StoreRig.file('all', [StoreRig.subset('Dev')]);
     */
    static file(name: string, subs: Subset[], extra: Partial<VarsFile> = {}): VarsFile {
        return { path: `Variables/${name}.md`, name, shape: 'sets', subsets: subs, ...extra };
    }

    /**
     * The file names of one call.
     *
     * @returns Names, in order.
     * @example
     * await rig.names(); // ['dev']
     */
    async names(): Promise<string[]> { return (await this.store.files()).map(f => f.fileName); }
}

suite('VariablesStore', () => {
    let rig: StoreRig;
    const { file, subset } = StoreRig;

    setup(() => { rig = new StoreRig(); });
    teardown(() => { rig.store.dispose(); rig.changes.dispose(); });

    test('a sets file arrives with one block per sub-set, fenceLang yaml VKs', async () => {
        rig.listing = [file('all', [subset('Dev'), subset('Prod', { index: 1 })])];
        const [f, ...rest] = await rig.store.files();
        assert.strictEqual(rest.length, 0);
        assert.deepStrictEqual(f.blocks.map(b => [b.heading, b.fenceLang]), [['Dev', 'yaml VKs'], ['Prod', 'yaml VKs']]);
        assert.strictEqual(f.filePath, '/v/Variables/all.md');
        assert.strictEqual(f.relativePath, 'all.md');
        assert.deepStrictEqual(f.frontmatter, { artifactType: 'Variables' });
    });

    test('a flat file has blocks: [] and its vars on the top level', async () => {
        rig.listing = [{ path: 'Variables/simple.md', name: 'simple', shape: 'flat', title: 'S', tags: ['a'], subsets: [subset('')] }];
        const [f] = await rig.store.files();
        assert.deepStrictEqual(f.blocks, []);
        assert.deepStrictEqual(f.vars, [{ name: 'VK-a', defaultValue: '' }]);
        assert.deepStrictEqual(f.frontmatter, { artifactType: 'Variables', title: 'S', tags: ['a'] });
    });

    test('files with a file error or a sub-set error are left out', async () => {
        const bad = { code: 'vars.bad', params: {} };
        rig.listing = [
            file('good', [subset('Dev')]),
            file('io', [], { error: { code: 'io.failed' } }),
            file('fileLevel', [subset('Dev')], { varsError: bad }),
            file('inSet', [subset('A'), subset('B', { varsError: bad })]),
        ];
        assert.deepStrictEqual(await rig.names(), ['good']);
    });

    test('hostile: a path outside the vault drops that row only', async () => {
        rig.listing = [file('evil', [subset('Dev')], { path: '../x.md' }), file('dev', [subset('Dev')])];
        assert.deepStrictEqual(await rig.names(), ['dev']);
        assert.strictEqual(rig.logged.length, 1);
    });

    test('the second call is cached: same references, one vars.list', async () => {
        rig.listing = [file('dev', [subset('Dev')])];
        assert.strictEqual(await rig.store.files(), await rig.store.files());
        assert.strictEqual(rig.requests, 1);
    });

    test('a failed vars.list yields [] and is never cached', async () => {
        let n = 0;
        rig.fake.on('vars.list', () => (++n === 1
            ? { error: { code: 'io.failed', params: {} } }
            : { result: { files: [file('dev', [subset('Dev')])] } }));
        assert.deepStrictEqual(await rig.names(), []);
        assert.deepStrictEqual(await rig.names(), ['dev']);
        assert.strictEqual(rig.requests, 2);
    });

    test('hostile: the vault changes while files() is open: [] and the next call asks again', async () => {
        rig.listing = [file('dev', [subset('Dev')])];
        const open = rig.store.files();
        rig.vault.select('/other');
        assert.deepStrictEqual(await open, []);
        assert.deepStrictEqual(await rig.names(), ['dev']);
        assert.strictEqual(rig.requests, 2);
    });

    test('a list that was invalidated while open is not cached', async () => {
        const open = rig.store.files();
        rig.store.invalidate();
        await open;
        await rig.store.files();
        assert.strictEqual(rig.requests, 2);
    });

    test('the cache is per vault', async () => {
        await rig.store.files();
        rig.vault.select('/other');
        await rig.store.files();
        assert.strictEqual(rig.requests, 2);
    });

    test('no vault: [] without asking the engine, and nothing cached', async () => {
        rig.vault.select(undefined);
        assert.deepStrictEqual(await rig.names(), []);
        assert.strictEqual(rig.requests, 0);
        rig.vault.select('/v');
        await rig.store.files();
        assert.strictEqual(rig.requests, 1);
    });
});
