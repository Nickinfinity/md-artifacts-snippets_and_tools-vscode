import * as assert from 'node:assert';
import * as path from 'node:path';
import { EngineRequestError, SessionVault } from 'md-artifacts-client-lib-ts/core';
import { VaultPlaces } from '../src/shared/vault-places.js';

const ROOT = path.resolve('/v');

/** Places over a vault (or none) and the lines they logged. */
class Fixture {
    readonly lines: string[] = [];
    readonly places: VaultPlaces;

    constructor(root: string | undefined) {
        const vault = new SessionVault();
        vault.select(root);
        this.places = new VaultPlaces(vault, { write: line => { this.lines.push(line); } });
    }
}

suite('VaultPlaces (T2.3)', () => {
    test('a refused row is skipped and logged, the others stay', () => {
        const rows = [{ path: 'a.md' }, { path: '../x.md' }, { path: 'b.md' }];
        const { places, lines } = new Fixture(ROOT);

        const found = places.places(rows);

        assert.deepStrictEqual(found.map(f => f.place.absolute), [path.join(ROOT, 'a.md'), path.join(ROOT, 'b.md')]);
        assert.deepStrictEqual(found.map(f => f.row), [rows[0], rows[2]]);
        assert.strictEqual(lines.length, 1);
        assert.ok(lines[0].includes('../x.md'), lines[0]);
    });

    test('hostile paths give no place, and a logged line stays one line', () => {
        const rows = ['', '.', '/etc/passwd', 'a/../../x', 'a//b', '../x\ny'].map(p => ({ path: p }));
        const { places, lines } = new Fixture(ROOT);

        assert.deepStrictEqual(places.places(rows), []);
        assert.strictEqual(lines.length, rows.length);
        assert.ok(lines.every(line => !line.includes('\n')));
    });

    test('a path that is no string is skipped', () => {
        const { places, lines } = new Fixture(ROOT);
        assert.deepStrictEqual(places.places([{ path: 7 as unknown as string }]), []);
        assert.strictEqual(lines.length, 1);
    });

    test('without a vault, a list is empty and one place throws', () => {
        const { places, lines } = new Fixture(undefined);
        assert.deepStrictEqual(places.places([{ path: 'a.md' }]), []);
        assert.deepStrictEqual(lines, []);
        assert.throws(() => places.place('a.md'),
            (e: unknown) => e instanceof EngineRequestError && e.message === 'vault.not_selected');
    });

    test('place answers inside the vault and refuses a path outside it', () => {
        const { places } = new Fixture(ROOT);
        assert.strictEqual(places.place('s/a.md').absolute, path.join(ROOT, 's', 'a.md'));
        assert.throws(() => places.place('../x.md'), EngineRequestError);
    });
});
