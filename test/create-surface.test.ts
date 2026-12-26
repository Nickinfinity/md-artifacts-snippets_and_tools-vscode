import * as assert from 'node:assert';
import { ARTIFACTS } from '../src/types/constants.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import type { ArtifactType } from '../src/types/parsed-artifact.types.js';

const kinds = new KindPresenter(ARTIFACTS);

/**
 * Unit tests for the create-surface derivation added on top of `ARTIFACTS`
 * (VSX-203). These three accessors replace ad-hoc per-surface literals
 * elsewhere on the create path: everything here is derived from
 * `ARTIFACTS.contexts` / `createForm` / `writesFile`, never hardcoded.
 */
suite('create-surface derivation', () => {

    // ── isInContext ──────────────────────────────────────────────────────────

    suite('isInContext', () => {
        test('matches an explicit surface', () => {
            assert.strictEqual(kinds.isInContext('Command', 'terminal'), true);
        });

        test('rejects a surface not declared', () => {
            assert.strictEqual(kinds.isInContext('Command', 'editor'), false);
        });

        test('"all" in contexts matches every surface', () => {
            assert.strictEqual(kinds.isInContext('Variables', 'editor'), true);
            assert.strictEqual(kinds.isInContext('Variables', 'terminal'), true);
            assert.strictEqual(kinds.isInContext('Variables', 'explorer'), true);
        });

        test('a both-context type (AIPrompt) matches editor and terminal only', () => {
            assert.strictEqual(kinds.isInContext('AIPrompt', 'editor'), true);
            assert.strictEqual(kinds.isInContext('AIPrompt', 'terminal'), true);
            assert.strictEqual(kinds.isInContext('AIPrompt', 'explorer'), false);
        });
    });

    // ── getCreateTypesForSurface — queryable-surface truth table ───────────────
    // 'all' is deliberately unrepresentable here: it is only ever a *declaration*
    // inside an entry's `contexts` (meaning "every surface"), never a surface a
    // caller can query — narrowing the parameter to Exclude<ArtifactContext, 'all'>
    // makes that nonsense query a compile error instead of a silently-empty answer.

    suite('getCreateTypesForSurface', () => {
        test('terminal', () => {
            assert.deepStrictEqual(kinds.getCreateTypesForSurface('terminal'), ['Command', 'AIPrompt']);
        });

        test('editor', () => {
            assert.deepStrictEqual(kinds.getCreateTypesForSurface('editor'), ['Snippet', 'AIPrompt']);
        });

        test('explorer', () => {
            assert.deepStrictEqual(kinds.getCreateTypesForSurface('explorer'), ['AIAgentsConfig', 'Template']);
        });

        test('Variables is absent from every surface (no createForm)', () => {
            const surfaces: ReadonlyArray<'editor' | 'terminal' | 'explorer'> =
                ['editor', 'terminal', 'explorer'];
            for (const surface of surfaces) {
                const types: ArtifactType[] = kinds.getCreateTypesForSurface(surface);
                assert.ok(!types.includes('Variables'), `Variables leaked into surface "${surface}"`);
            }
        });
    });

    // ── getIndexCapableTypes ─────────────────────────────────────────────────

    suite('getIndexCapableTypes', () => {
        test('is exactly the explorer writesFile types, in ARTIFACTS order', () => {
            assert.deepStrictEqual(kinds.getIndexCapableTypes(), ['AIAgentsConfig', 'Template']);
        });
    });
});
