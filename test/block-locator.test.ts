import * as assert from 'node:assert';
import { EngineRequestError } from 'md-artifacts-client-lib-ts/core';
import { BlockLocator } from '../src/delivery/block-locator.js';
import { FakeArtifacts, FakeEngine } from './fake-engine.js';

const block = (heading: string) => ({ heading, description: '', code: heading, vars: [] });

suite('BlockLocator', () => {
    let fake: FakeEngine;
    const locator = (): BlockLocator => new BlockLocator(new FakeArtifacts(fake).gateway());
    const reply = (headings: string[]): void => {
        fake.on('artifact.read', () => ({ result: {
            filePath: 'Snippets/multi.md', fileName: 'multi', hash: 'h', code: '', vars: [],
            frontmatter: { artifactType: 'Snippet' }, blocks: headings.map(block),
        } }));
    };
    setup(() => { fake = new FakeEngine(); });

    test('a heading gives its index, the first one when headings repeat, with the note as read', async () => {
        reply(['One', 'Two', 'Two']);
        const found = await locator().find('Snippets/multi.md', { kind: 'multi', heading: 'Two' });
        assert.strictEqual(found.index, 1);
        assert.strictEqual(found.note.ref.hash, 'h');
        assert.deepStrictEqual(fake.received.map(r => r.params), [{ path: 'Snippets/multi.md' }]);
    });

    test('no index without a heading reference and for a heading that is gone', async () => {
        reply(['One']);
        for (const ref of [undefined, { kind: 'single' as const }, { kind: 'multi' as const, heading: 'Gone' }]) {
            assert.strictEqual((await locator().find('Snippets/multi.md', ref)).index, undefined);
        }
    });

    test('a failed read is thrown, not swallowed', async () => {
        fake.on('artifact.read', () => ({ error: { code: 'path.not_found', params: { path: 'x' } } }));
        await assert.rejects(locator().find('x', { kind: 'single' }),
            (e: unknown) => e instanceof EngineRequestError && e.data.code === 'path.not_found');
    });
});
