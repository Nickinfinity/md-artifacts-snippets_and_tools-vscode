import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { GuardedWrite, type EngineRequestError } from 'md-artifacts-client-lib-ts/core';
import { VariablesFeature } from 'md-artifacts-client-lib-ts/features/variables';
import { Html } from 'md-artifacts-client-lib-ts/vscode';
import { VarSetDiffView } from '../src/preview/var-set-diff-view.js';
import { VarSetPanel, type VarSetFormOpener } from '../src/preview/var-set-panel.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import { FakeEngine } from './fake-engine.js';

// T3.6 (ex T3.12): save-as goes through varsets.save; an existing set is never overwritten.
suite('VarSetPanel.save — varsets.save through the engine', () => {
    let fake: FakeEngine;
    let toasts: string[];
    let infos: string[];
    let invalidated: number;
    let root: string | undefined;
    let asked: string[];
    let opened: Parameters<VarSetFormOpener['open']>[];
    let panel: VarSetPanel;

    setup(() => {
        fake = new FakeEngine();
        toasts = []; infos = []; invalidated = 0; root = '/v'; opened = []; asked = [];
        const errors = { report: (e: EngineRequestError) => { toasts.push(e.data.code); } };
        panel = new VarSetPanel({
            variables: new VariablesFeature().create(fake), errors,
            writes: new GuardedWrite({ askReload: async name => { asked.push(name); return false; }, askOverwrite: async () => false }, errors),
            store: { invalidate: () => { invalidated++; } }, vault: { get path() { return root; } },
            notifier: { error: async m => { toasts.push(m); return undefined; }, info: async m => { infos.push(m); return undefined; } },
            diff: new VarSetDiffView(new Html()),
            form: { open: (...args) => { opened.push(args); } },
            preview: {
                getCurrentArtifact: () => ({ frontmatter: { tags: ['env'] } }) as unknown as ParsedArtifactFile,
                postMessage: () => undefined, rememberAppliedSet: () => undefined,
            },
        });
    });

    const payload = { title: 'Local Dev', description: '', tags: ['env'], pairs: [['VK-a', ''], ['VK-host', 'localhost']] as [string, string][] };
    const saves = () => fake.received.filter(r => r.method === 'varsets.save').map(r => r.params as { description?: string });
    const saved = () => ({ result: { path: 'Variables/local-dev.md', hash: 'c764' } });

    test('ok: params match op case varsets.save/ok, invalidate once, true', async () => {
        fake.on('varsets.save', saved);
        assert.strictEqual(await panel.save(payload), true);
        assert.deepStrictEqual(saves(), [{ title: 'Local Dev', description: '', tags: ['env'], values: { 'VK-a': '', 'VK-host': 'localhost' } }]);
        assert.strictEqual(invalidated, 1);
        assert.deepStrictEqual(infos, [vscode.l10n.t('Variable set saved: {0}', 'Local Dev')]);
    });

    test('a non-empty description is sent', async () => {
        fake.on('varsets.save', saved);
        await panel.save({ ...payload, description: ' dev box ' });
        assert.strictEqual(saves()[0].description, 'dev box');
    });

    test('file.exists: one request, no update, no invalidate, false', async () => {
        fake.on('varsets.save', () => ({ error: { code: 'file.exists', params: { path: 'Variables/local-dev.md' } } }));
        assert.strictEqual(await panel.save(payload), false);
        assert.strictEqual(fake.received.length, 1);
        assert.strictEqual(invalidated, 0);
        assert.deepStrictEqual(toasts, ['file.exists']);
    });

    test('blank title: exactly one varsets.save, vars.bad_title toast, write false (form stays open)', async () => {
        fake.on('varsets.save', () => ({ error: { code: 'vars.bad_title', params: {} } }));
        assert.strictEqual(await panel.save({ ...payload, title: '  ' }), false);
        assert.strictEqual(saves().length, 1);
        assert.deepStrictEqual(toasts, ['vars.bad_title']);
    });

    test('file.conflict: asks once, no toast, no invalidate, false', async () => {
        fake.on('varsets.save', () => ({ error: { code: 'file.conflict', params: { path: 'Variables/local-dev.md' } } }));
        assert.strictEqual(await panel.save(payload), false);
        assert.deepStrictEqual([asked, toasts, invalidated], [['local-dev.md'], [], 0]);
    });

    test('save as set: values that are no text are left out of the form', async () => {
        await panel.handleSaveAsVarSet({ values: { 'VK-host': 'localhost', 'VK-null': null, 'VK-list': ['x'] } });
        assert.deepStrictEqual(opened.map(([values]) => values), [{ 'VK-host': 'localhost' }]);
    });

    test('save as set: the form gets the non-empty values and the tags; its writer saves', async () => {
        fake.on('varsets.save', saved);
        await panel.handleSaveAsVarSet({ values: { 'VK-a': '', 'VK-host': 'localhost' } });
        assert.strictEqual(opened.length, 1);
        const [values, tags, write] = opened[0];
        assert.deepStrictEqual([values, tags], [{ 'VK-host': 'localhost' }, ['env']]);
        assert.strictEqual(await write(payload), true);
        assert.strictEqual(saves().length, 1);
    });

    test('save as set: no value or no vault opens no form and says why', async () => {
        await panel.handleSaveAsVarSet({ values: { 'VK-a': '' } });
        root = undefined;
        await panel.handleSaveAsVarSet({ values: { 'VK-a': '1' } });
        assert.strictEqual(opened.length, 0);
        assert.deepStrictEqual(infos, [vscode.l10n.t('No values to save — fill at least one variable first.')]);
        assert.deepStrictEqual(toasts, [vscode.l10n.t('Variables directory is not configured. Open the Settings panel to enable it.')]);
    });
});
