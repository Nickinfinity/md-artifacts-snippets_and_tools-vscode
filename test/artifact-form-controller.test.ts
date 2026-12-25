import * as assert from 'node:assert';
import type { ArtifactFormBlock } from '../src/types/artifact-form.types.js';
import type { ParsedVar } from '../src/types/parsed-artifact.types.js';
import { pruneVarsForSave } from '../src/ui/panels/artifactForm/panel.helpers.js';

// ── pruneVarsForSave ──────────────────────────────────────────────────────────

suite('pruneVarsForSave', () => {

    function makeBlock(code: string, vars: ParsedVar[]): ArtifactFormBlock {
        return { heading: '', description: '', language: 'javascript', code, vars };
    }

    test('keeps var whose token is present in code', () => {
        const block = makeBlock('const x = <VK-host>;', [{ name: 'VK-host', defaultValue: '' }]);
        const [pruned] = pruneVarsForSave([block]);
        assert.deepStrictEqual(pruned!.vars, [{ name: 'VK-host', defaultValue: '' }]);
    });

    test('drops orphan var with empty default', () => {
        const block = makeBlock('no tokens here', [{ name: 'VK-host', defaultValue: '' }]);
        const [pruned] = pruneVarsForSave([block]);
        assert.deepStrictEqual(pruned!.vars, []);
    });

    test('keeps orphan var with non-empty default', () => {
        const block = makeBlock('no tokens here', [{ name: 'VK-host', defaultValue: 'localhost' }]);
        const [pruned] = pruneVarsForSave([block]);
        assert.deepStrictEqual(pruned!.vars, [{ name: 'VK-host', defaultValue: 'localhost' }]);
    });

    test('processes multiple blocks independently', () => {
        const b0 = makeBlock('<VK-a>', [{ name: 'VK-a', defaultValue: '' }]);
        const b1 = makeBlock('no tokens', [{ name: 'VK-b', defaultValue: '' }]);
        const [p0, p1] = pruneVarsForSave([b0, b1]);
        assert.strictEqual(p0!.vars.length, 1);
        assert.strictEqual(p1!.vars.length, 0);
    });
});
