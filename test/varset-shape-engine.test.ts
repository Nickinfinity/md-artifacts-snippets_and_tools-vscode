import * as assert from 'node:assert';
import { VaultPath } from 'md-artifacts-client-lib-ts/core';
import { VariablesFeature, type VariablesFile } from 'md-artifacts-client-lib-ts/features/variables';
import { VariableMapper } from '../src/shared/variable-mapper.js';
import { VarSetMapper } from '../src/variables/var-set-mapper.js';
import { FakeEngine } from './fake-engine.js';
import { DEFAULT_SUBSET_NAME } from '../src/ui/panels/varsetForm/varsetForm.subsets.js';
import type { VarsFile } from '../src/types/engine.types.js';
import { recordedRead, recordedVarsList } from './recorded.js';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * `VarSetMapper.shapeOf` must agree with the engine's own `shape` on every recorded Variables file
 * (listed and read), and the default sub-set name must be the one `vars.subset.add` writes.
 */
const files = (recordedVarsList() as { files: readonly VarsFile[] }).files;

suite('varset shape — pinned to the engine', () => {
    const mapper = new VarSetMapper(new VariableMapper());

    test('the recording set covers blank, flat and sets (>= 5 files)', () => {
        assert.ok(files.length >= 5, `only ${files.length} recorded files`);
        assert.deepStrictEqual([...new Set(files.map(f => f.shape))].sort(), ['blank', 'flat', 'sets']);
    });

    test('shapeOf(toParsed(row)) equals the engine shape for every file', async () => {
        const fake = new FakeEngine().on('vars.list', () => ({ result: recordedVarsList() }));
        const rows: readonly VariablesFile[] = await new VariablesFeature().create(fake).list();
        assert.strictEqual(rows.length, files.length);
        rows.forEach((row, i) => {
            const parsed = mapper.toParsed(row, VaultPath.fromRelative(row.path, '/v'));
            assert.strictEqual(mapper.shapeOf(parsed), files[i].shape, row.path);
        });
    });

    test('shapeOf(read) equals the engine shape for every file', () => {
        for (const f of files) {
            assert.strictEqual(mapper.shapeOf(recordedRead(path.basename(f.path, '.md'))), f.shape, f.path);
        }
    });
});

suite('varset default sub-set name — pinned to vars.subset.add', () => {
    test('DEFAULT_SUBSET_NAME is the heading the engine writes onto a flat file', () => {
        const dir = path.join(__dirname, '..', '..', 'test', 'fixtures', 'engine', 'op-cases', 'vars.subset.add');
        const c = JSON.parse(fs.readFileSync(path.join(dir, 'flat.json'), 'utf8')) as { expect_files: Record<string, string> };
        assert.ok(c.expect_files['Variables/flat.md']?.includes(`## ${DEFAULT_SUBSET_NAME}\n`));
    });
});
