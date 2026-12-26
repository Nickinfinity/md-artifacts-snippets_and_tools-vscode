import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { GuardedWrite, type EngineRequestError } from 'md-artifacts-client-lib-ts/core';
import { VariablesFeature } from 'md-artifacts-client-lib-ts/features/variables';
import { Html } from 'md-artifacts-client-lib-ts/vscode';
import { FakeEngine } from './fake-engine.js';
import type { ApplyChange, VarSetRef } from '../src/types/varset.types.js';
import { VarSetDiffView } from '../src/preview/var-set-diff-view.js';
import { VarSetPanel } from '../src/preview/var-set-panel.js';
import type { EngineResult } from '../src/types/engine.types.js';

/**
 * T4.4 — the var-set apply diff comes from `varsets.apply`, never from TS `applyVarSet`.
 * Replies are seeded from the engine op cases; the fake never computes an apply.
 */

const CASES = path.join(__dirname, '../../test/fixtures/engine/op-cases/varsets.apply');
const expectOf = (n: string): EngineResult<'varsets.apply'> =>
    (JSON.parse(fs.readFileSync(path.join(CASES, `${n}.json`), 'utf8')) as { expect: EngineResult<'varsets.apply'> }).expect;
const errorOf = (n: string): string =>
    (JSON.parse(fs.readFileSync(path.join(CASES, `${n}.json`), 'utf8')) as { expect_error: string }).expect_error;

const FLAT: VarSetRef = { label: 'Dev', path: 'Variables/flat.md' };
const TYPED = { 'VK-host': 'x', 'VK-zzz': 'o' };

suite('varsets.apply → diff step', () => {
    let fake: FakeEngine;
    let toasts: string[];
    let posts: Record<string, unknown>[];
    let shown: readonly ApplyChange[];
    let ctrl: VarSetPanel;

    const applies = (): { params: Record<string, unknown> }[] => fake.received.filter(r => r.method === 'varsets.apply') as { params: Record<string, unknown> }[];
    const named = (c: string): Record<string, unknown>[] => posts.filter(p => p.command === c);

    setup(() => {
        toasts = []; posts = []; shown = [];
        fake = new FakeEngine();
        const errors = { report: (e: EngineRequestError) => { toasts.push(e.data.code); } };
        const view = new VarSetDiffView(new Html());
        ctrl = new VarSetPanel({
            variables: new VariablesFeature().create(fake), errors,
            writes: new GuardedWrite({ askReload: async () => false, askOverwrite: async () => false }, errors),
            store: { invalidate: () => undefined }, vault: { path: '/v' },
            notifier: { error: async () => undefined, info: async () => undefined },
            diff: { html: m => { shown = m.changes; return view.html(m); } },
            form: { open: () => undefined },
            preview: { getCurrentArtifact: () => undefined, postMessage: m => { posts.push(m); }, rememberAppliedSet: () => undefined },
        });
    });

    test('flat ref: one varsets.apply, no subset key, three diff rows from the reply', async () => {
        fake.on('varsets.apply', () => ({ result: expectOf('mixed_actions') }));
        await ctrl.showDiffFor(FLAT, TYPED);
        assert.strictEqual(applies().length, 1);
        assert.deepStrictEqual(applies()[0].params, { path: 'Variables/flat.md', values: TYPED });
        const html = String(named('showVarSetDiff')[0].html);
        for (const c of ['diff-overridden', 'diff-filled', 'diff-kept']) { assert.ok(html.includes(c), c); }
    });

    test('confirm posts the reply values and the filled/overridden names', async () => {
        const reply = expectOf('mixed_actions');
        fake.on('varsets.apply', () => ({ result: reply }));
        await ctrl.showDiffFor(FLAT, TYPED);
        ctrl.handleConfirmApply();
        const applied = named('varSetApplied');
        assert.strictEqual(applied.length, 1);
        assert.deepStrictEqual(applied[0].values, reply.values);
        assert.deepStrictEqual(applied[0].varNames, ['VK-host', 'VK-port']);
    });

    test('sets ref: subset sent verbatim', async () => {
        fake.on('varsets.apply', () => ({ result: expectOf('sets') }));
        const ref: VarSetRef = { label: 'Dev', path: 'Variables/sets.md', subset: { index: 0, heading: 'Dev' } };
        await ctrl.showDiffFor(ref, {});
        assert.deepStrictEqual(applies()[0].params, { path: 'Variables/sets.md', subset: { index: 0, heading: 'Dev' }, values: {} });
    });

    test('a failed apply clears the previous diff: one toast, no second diff, confirm applies nothing', async () => {
        fake.on('varsets.apply', () => ({ result: expectOf('mixed_actions') }));
        await ctrl.showDiffFor(FLAT, TYPED);
        fake.on('varsets.apply', () => ({ error: { code: errorOf('mismatch'), params: {} } }));
        await ctrl.showDiffFor(FLAT, TYPED);
        assert.strictEqual(named('showVarSetDiff').length, 1);
        assert.strictEqual(toasts.length, 1);
        ctrl.handleConfirmApply();
        assert.strictEqual(named('varSetApplied').length, 0);
    });

    test('SEC: a reply with a hostile action or a non-string name is refused whole: one toast, nothing rendered', async () => {
        const good = expectOf('mixed_actions').changes[1];
        for (const bad of [
            { action: '"><img src=x onerror=alert(1)>', name: 'VK-evil', oldValue: '', newValue: 'n' },
            { action: 'filled', name: 42, oldValue: '', newValue: 'n' },
        ]) {
            toasts.length = 0;
            fake.on('varsets.apply', () => ({ result: { changes: [bad, good], values: { 'VK-port': '3000' } } }));
            await ctrl.showDiffFor(FLAT, {});
            assert.deepStrictEqual(posts, []);
            assert.strictEqual(toasts.length, 1);
        }
    });

    test('SEC: a malformed reply posts nothing, leaves nothing confirmable, one toast', async () => {
        fake.on('varsets.apply', () => ({ result: expectOf('mixed_actions') }));
        await ctrl.showDiffFor(FLAT, TYPED);
        fake.on('varsets.apply', () => ({ result: { changes: 'x', values: {} } }));
        await ctrl.showDiffFor(FLAT, TYPED);
        assert.strictEqual(named('showVarSetDiff').length, 1);
        assert.strictEqual(toasts.length, 1);
        ctrl.handleConfirmApply();
        assert.strictEqual(named('varSetApplied').length, 0);
    });

    test('applySet drops structured rows and values, blanks a structured oldValue', async () => {
        const mixed = expectOf('mixed_actions');
        const structured = expectOf('structured');
        const odd = { action: 'kept' as const, name: 'VK-odd', newValue: 'n', oldValue: { a: '1' } };
        const merged = {
            changes: [...mixed.changes, ...structured.changes, odd],
            values: { ...mixed.values, ...structured.values, 'VK-odd': 'n' },
        } as unknown as EngineResult<'varsets.apply'>;
        fake.on('varsets.apply', () => ({ result: merged }));
        await ctrl.showDiffFor(FLAT, {});
        const rows = mixed.changes.map(({ name, action, oldValue, newValue }) => ({ name, action, after: newValue, before: oldValue }));
        assert.deepStrictEqual(shown, [...rows, { name: 'VK-odd', action: 'kept', after: 'n', before: '' }]);
        ctrl.handleConfirmApply();
        assert.deepStrictEqual(named('varSetApplied')[0].values, { ...mixed.values, 'VK-odd': 'n' });
        assert.ok(!('VK-db' in (named('varSetApplied')[0].values as object)));
    });

    test('SEC: a value with markup shows escaped in the diff', async () => {
        const evil = '<script>alert("x")</script>';
        fake.on('varsets.apply', () => ({ result: { values: { [evil]: evil }, changes: [{ name: evil, oldValue: evil, newValue: evil, action: 'overridden' }] } }));
        await ctrl.showDiffFor({ label: evil, path: 'Variables/flat.md' }, {});
        const out = String(named('showVarSetDiff')[0].html);
        assert.ok(!out.includes('<script'), out);
        assert.strictEqual(out.split('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;').length - 1, 4);
    });
});
