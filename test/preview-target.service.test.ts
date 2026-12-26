import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PreviewTarget } from '../src/preview/preview-target.js';
import type { PreviewVarTarget } from '../src/types/varset.types.js';

/**
 * Unit tests for the `vscode`-free "which preview receives variable values"
 * holder (T3.5). Each test builds its own instance: there is no shared slot.
 */
suite('PreviewTarget', () => {

    /** A minimal stand-in for a live preview; none of its methods are exercised here — only identity matters. */
    function fakeTarget(): PreviewVarTarget {
        return {
            applyVarSet: () => { /* not exercised — registry only stores identity */ },
            currentValues: () => ({}),
            saveAsSet: async () => { /* not exercised — registry only stores identity */ },
        };
    }

    test('set/get round trip; release() clears the slot', () => {
        const targets = new PreviewTarget();
        const targetA = fakeTarget();
        const release = targets.set(targetA);
        assert.strictEqual(targets.get(), targetA);

        release();
        assert.strictEqual(targets.get(), undefined, 'release() must clear the slot');
    });

    test('a stale release must not clear a newer target', () => {
        const targets = new PreviewTarget();
        const targetB = fakeTarget();

        const first = targets.set(fakeTarget());
        targets.set(targetB);
        first(); // the FIRST target's release, called late

        assert.strictEqual(targets.get(), targetB, 'a stale release must not clear a newer target');
    });

    test('listeners hear register and release until they unsubscribe', () => {
        const targets = new PreviewTarget();
        const heard: boolean[] = [];
        const off = targets.onChanged(active => heard.push(active));

        targets.set(fakeTarget())();
        off();
        targets.set(fakeTarget());

        assert.deepStrictEqual(heard, [true, false]);
    });

    test('registry source stays vscode-free', () => {
        const src = fs.readFileSync(
            path.resolve(__dirname, '..', '..', 'src', 'preview', 'preview-target.ts'),
            'utf8',
        );
        assert.doesNotMatch(src, /(from\s*|import\s*\(\s*|require\s*\(\s*)['"]vscode['"]/, 'the registry must stay vscode-free');
    });
});
