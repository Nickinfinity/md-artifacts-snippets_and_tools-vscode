import * as assert from 'node:assert';
import { EngineRequestError } from 'md-artifacts-client-lib-ts/core';
import { FakeEngine, loadOpCases } from './fake-engine.js';

suite('fake-engine', () => {
    test('async handler: replies keep request order, nothing leaves before release', async () => {
        let release!: () => void;
        const gate = new Promise<void>(r => { release = r; });
        const fake = new FakeEngine()
            .on('a', async () => { await gate; return { result: 'A' }; })
            .on('b', () => ({ result: 'B' }));
        const replies: unknown[] = [];
        const both = ['a', 'b'].map(op => fake.request(op, {}).then(r => replies.push(r)));
        await new Promise(r => setTimeout(r, 20));
        assert.strictEqual(replies.length, 0, 'nothing may leave before release');
        release();
        await Promise.all(both);
        assert.deepStrictEqual(replies, ['A', 'B']);
    });

    test('a throwing handler answers op.internal and later requests are still answered', async () => {
        const fake = new FakeEngine()
            .on('boom', async () => { throw new Error('x'); })
            .on('b', () => ({ result: 'B' }));
        await assert.rejects(fake.request('boom', {}), (e: unknown) => e instanceof EngineRequestError && e.data.code === 'op.internal');
        assert.strictEqual(await fake.request('b', {}), 'B');
    });

    test('loadOpCases normalises and pins the corpus', () => {
        const cases = loadOpCases();
        const find = (m: string, n: string) => cases.find(c => c.method === m && c.name === n);
        assert.deepStrictEqual(find('config.get', 'none')?.params, {});
        assert.ok(Array.isArray(find('artifact.read', 'array_params')?.params));
        assert.strictEqual((find('artifact.read', 'flagged')?.expect as any).layout.payload, 'flags');
        assert.ok(cases.every(c => c.method !== 'system.ops'));
        assert.strictEqual(cases.length, 476);
    });
});
