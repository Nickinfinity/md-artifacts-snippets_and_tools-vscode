import * as assert from 'node:assert';
import * as path from 'node:path';
import { EngineRequestError, NoteRef, SessionVault, type Note, type NoteBlock } from 'md-artifacts-client-lib-ts/core';
import { VariableMapper } from '../src/shared/variable-mapper.js';
import { NoteMapper } from '../src/notes/note-mapper.js';
import { VaultPlaces } from '../src/shared/vault-places.js';
import { FakeArtifacts, FakeEngine } from './fake-engine.js';
import { recordedRead } from './recorded.js';

const ROOT = path.resolve('/v');
const vault = new SessionVault();
vault.select(ROOT);
const mapper = new NoteMapper(new VaultPlaces(vault, { write: () => undefined }), new VariableMapper());

const block = (over: Partial<NoteBlock> = {}): NoteBlock =>
    ({ heading: '', description: '', language: 'bash', code: 'x', variables: [], ...over });
const note = (over: Partial<Note> = {}): Note => ({
    ref: new NoteRef('Snippets/sub/a.md', 'h1'), name: 'a', isIndex: false, type: 'Snippet', title: 'A',
    description: '', tags: [], properties: {}, blocks: [block()], layout: {}, ...over,
});
const recorded = async (name: string): Promise<Note> =>
    new FakeArtifacts(new FakeEngine().on('artifact.read', () => ({ result: recordedRead(name) }))).gateway().read('a.md');

suite('engine adapt', () => {
    test('escaped or empty paths throw, nothing returned', () => {
        for (const p of ['../x.md', '../../etc/x.md', '', '/etc/x.md', 'a/../b.md']) {
            let parsed: unknown;
            assert.throws(() => { parsed = mapper.toParsed(note({ ref: new NoteRef(p, 'h') })); },
                (e: unknown) => e instanceof EngineRequestError && e.data.code === 'client.protocol', p);
            assert.strictEqual(parsed, undefined);
        }
    });

    test('read maps paths, ref, layout', () => {
        const source = note({ layout: { layout: { payload: 'flags' } } });
        const r = mapper.toParsed(source);
        assert.strictEqual(r.filePath, path.join(ROOT, 'Snippets', 'sub', 'a.md'));
        assert.strictEqual(r.relativePath, 'sub/a.md');
        assert.strictEqual(r.fileName, 'a');
        assert.strictEqual(r.ref, source.ref);
        assert.strictEqual(r.layout, source.layout);
    });

    test('empty texts leave their keys out', () => {
        const r = mapper.toParsed(note({ title: '', blocks: [block({ language: '' })] }));
        assert.deepStrictEqual(r.frontmatter, { artifactType: 'Snippet' });
        const headed = mapper.toParsed(note({ blocks: [block({ heading: 'H', language: '' })] }));
        assert.ok(!('fenceLang' in headed.blocks[0]));
    });

    test('one block without a heading is a note without blocks; headings give the first block on top', () => {
        const one = mapper.toParsed(note({ isIndex: true, properties: { target: 'CLAUDE.md' } }));
        assert.deepStrictEqual([one.code, one.blocks], ['x', []]);
        assert.deepStrictEqual(one.frontmatter,
            { artifactType: 'Snippet', title: 'A', language: 'bash', target: 'CLAUDE.md', index: true });
        const two = mapper.toParsed(note({ blocks: [block({ heading: 'One', code: '1' }), block({ heading: 'Two', code: '2' })] }));
        assert.deepStrictEqual([two.code, two.blocks.map(b => b.heading)], ['1', ['One', 'Two']]);
    });

    test('vars carry only name + defaultValue', () => {
        const variables = [{ name: 'VK-a', value: '1' }, { name: 'VK-l', value: ['x'] }, { name: 'VK-r', value: { k: 'v' } }];
        const r = mapper.toParsed(note({ blocks: [block({ variables })] }));
        assert.deepStrictEqual(r.vars, [
            { name: 'VK-a', defaultValue: '1' }, { name: 'VK-l', defaultValue: '' }, { name: 'VK-r', defaultValue: '' },
        ]);
    });

    test('a recorded read maps like the engine reply', async () => {
        const r = mapper.toParsed(await recorded('edit-3'));
        assert.strictEqual(r.relativePath, 'edit-3.md');
        assert.deepStrictEqual(r.blocks.map(b => b.heading), ['Development', 'Production']);
    });
});
