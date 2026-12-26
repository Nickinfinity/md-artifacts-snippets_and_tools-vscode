import * as assert from 'node:assert';
import { EngineRequestError, GuardedWrite, SessionVault } from 'md-artifacts-client-lib-ts/core';
import { FakeArtifacts } from './fake-engine.js';
import { blockAsArtifact } from '../src/app/bridge.services.js';
import { BlockLocator } from '../src/delivery/block-locator.js';
import { FormModelMapper } from '../src/notes/form-model-mapper.js';
import { NoteMapper } from '../src/notes/note-mapper.js';
import { BlockWriter } from '../src/preview/block-writer.js';
import { VariableMapper } from '../src/shared/variable-mapper.js';
import { VaultPlaces } from '../src/shared/vault-places.js';
import type { BlockRef } from '../src/types/delivery.types.js';
import { useVarsEngine, VAULT } from './vars-engine.js';

const MULTI = '---\nartifactType: AIAgentsConfig\ntitle: Multi\n---\n\n## One\n\n```bash\necho one\n```\n\n## Two\n\n```bash\necho 2\n```\n';
const SINGLE = '---\nartifactType: Snippet\ntitle: Solo\nlanguage: ts\n---\n\n```ts\nlet a = 1;\n```\n';
const FLAGGED = '---\nartifactType: AIPrompt\ntitle: Flagged\n---\n\nnotes\n\n%%oa:start One%%\nfirst\n%%oa:end%%\n\n%%oa:start Two%%\nsecond\n%%oa:end%%\n';
const FLAGGED_ERR = { code: 'artifact.not_serializable', params: { reason: 'flagged' } } as const;

suite('BlockWriter through the engine (T5.2)', () => {
    const eng = useVarsEngine();
    let asked: string[];
    let reported: string[];
    let lines: string[];
    let answer: boolean;
    let writer: BlockWriter;
    let notes: NoteMapper;

    setup(() => {
        asked = []; reported = []; lines = []; answer = false;
        const vault = new SessionVault();
        vault.select(VAULT.fsPath);
        const log = { write: (line: string) => { lines.push(line); } };
        const artifacts = new FakeArtifacts(eng().fake).gateway();
        const variables = new VariableMapper();
        notes = new NoteMapper(new VaultPlaces(vault, log), variables);
        const writes = new GuardedWrite(
            { askReload: async name => { asked.push(name); return answer; }, askOverwrite: async () => false },
            { report: error => { reported.push(error instanceof EngineRequestError ? error.data.code : String(error)); } },
        );
        writer = new BlockWriter(artifacts, new BlockLocator(artifacts), log, writes, notes, new FormModelMapper(variables));
    });

    /** Gives the served file the `flags` layout the real engine reports (the harness parses with the TS parser, which has none). */
    async function serveFlagged(rel: string): Promise<void> {
        eng().serve(rel, FLAGGED);
        const read = await eng().fake.request('artifact.read', { path: rel }) as Record<string, unknown>;
        eng().fake.on('artifact.read', () => ({ result: { ...read, layout: { payload: 'flags' } } }));
    }

    /** Reads `rel` through the fake and returns the artifact the preview would hold for `ref`. */
    async function open(rel: string, ref: BlockRef) {
        const file = notes.toParsed(await new FakeArtifacts(eng().fake).gateway().read(rel));
        const b = ref.kind === 'multi' ? file.blocks.find(x => x.heading === ref.heading) : undefined;
        return { file, hash: file.ref.hash, artifact: b ? blockAsArtifact(b, file) : file };
    }
    const write = (artifact: Awaited<ReturnType<typeof open>>['artifact'], blockRef: BlockRef, code: string) =>
        writer.write({ artifact, blockRef, code, reload: () => undefined });
    const patches = () => eng().calls('artifact.patch').map(c => c.params as { path: string; expectedHash: string; edit: Record<string, unknown> });
    const updates = () => eng().calls('artifact.update').map(c => c.params as { expectedHash: string; model: { title: string; layout?: { payload: string }; blocks: { code: string }[] } });
    const accept = (method: string) => eng().fake.on(method, p => ({ result: { path: (p as { path: string }).path, hash: 'h2' } }));

    test('single block sends patch {field:code} with the read hash', async () => {
        eng().serve('Snippets/solo.md', SINGLE);
        accept('artifact.patch');
        const o = await open('Snippets/solo.md', { kind: 'single' });
        const r = await write(o.artifact, { kind: 'single' }, 'let a = 2;');
        assert.ok(r, 'no result');
        assert.deepStrictEqual(patches().map(p => [p.expectedHash, p.edit]), [[o.hash, { field: 'code', code: 'let a = 2;' }]]);
        assert.strictEqual(updates().length, 0);
    });

    test('multi block sends block index + heading', async () => {
        eng().serve('AIAgentsConf/multi.md', MULTI);
        accept('artifact.patch');
        const ref: BlockRef = { kind: 'multi', heading: 'Two' };
        const o = await open('AIAgentsConf/multi.md', ref);
        const r = await write(o.artifact, ref, 'echo 2');
        assert.deepStrictEqual(patches()[0]?.edit, { field: 'code', block: 1, heading: 'Two', code: 'echo 2' });
        assert.strictEqual(patches()[0]?.expectedHash, o.hash);
        assert.strictEqual(r?.current.frontmatter.title, 'Two', 'current is the re-adapted block');
        assert.strictEqual(r?.file.frontmatter.title, 'Multi');
    });

    test('flagged: one patch, then one update from the fresh read; no toast', async () => {
        await serveFlagged('AIPrompts/f.md');
        eng().fake.on('artifact.patch', () => ({ error: FLAGGED_ERR }));
        accept('artifact.update');
        const ref: BlockRef = { kind: 'multi', heading: 'Two' };
        const o = await open('AIPrompts/f.md', ref);
        assert.strictEqual(o.artifact.frontmatter.title, 'Two'); // blockAsArtifact renamed it: must not leak into the model
        await write(o.artifact, ref, 'changed');
        assert.strictEqual(patches().length, 1);
        assert.strictEqual(updates().length, 1);
        const u = updates()[0]!;
        assert.strictEqual(u.expectedHash, o.hash);
        assert.strictEqual(u.model.layout?.payload, 'flags');
        assert.strictEqual(u.model.blocks.length, 2, 'the other region survives');
        assert.strictEqual(u.model.title, 'Flagged');
        assert.deepStrictEqual(u.model.blocks.map(b => b.code), ['first', 'changed']);
        assert.deepStrictEqual(reported, []);
    });

    test('conflict: modal, zero update', async () => {
        eng().serve('AIPrompts/f.md', FLAGGED);
        eng().fake.on('artifact.patch', () => ({ error: { code: 'file.conflict', params: { path: 'AIPrompts/f.md' } } }));
        const ref: BlockRef = { kind: 'multi', heading: 'Two' };
        const o = await open('AIPrompts/f.md', ref);
        const r = await write(o.artifact, ref, 'x');
        assert.strictEqual(r, undefined);
        assert.strictEqual(updates().length, 0);
        assert.deepStrictEqual(asked, ['f.md']);
    });

    test('the patch and its fallback carry the hash of the screen, not of the fresh read', async () => {
        await serveFlagged('AIPrompts/f.md');
        eng().fake.on('artifact.patch', () => ({ error: FLAGGED_ERR }));
        accept('artifact.update');
        const ref: BlockRef = { kind: 'multi', heading: 'Two' };
        const o = await open('AIPrompts/f.md', ref);
        const read = await eng().fake.request('artifact.read', { path: 'AIPrompts/f.md' }) as Record<string, unknown>;
        eng().fake.on('artifact.read', () => ({ result: { ...read, hash: 'changed-outside' } }));
        await write(o.artifact, ref, 'x');
        assert.deepStrictEqual([patches()[0]?.expectedHash, updates()[0]?.expectedHash], [o.hash, o.hash]);
    });

    test('flagged note, conflict, Reload whose read fails: the failure is reported, not only logged', async () => {
        await serveFlagged('AIPrompts/f.md');
        const ref: BlockRef = { kind: 'multi', heading: 'Two' };
        const o = await open('AIPrompts/f.md', ref);
        eng().fake.on('artifact.patch', () => ({ error: FLAGGED_ERR }));
        eng().fake.on('artifact.update', () => ({ error: { code: 'file.conflict', params: { path: 'AIPrompts/f.md' } } }));
        answer = true;
        const reload = () => { throw new EngineRequestError({ code: 'path.not_found', params: { path: 'AIPrompts/f.md' } }); };
        assert.strictEqual(await writer.write({ artifact: o.artifact, blockRef: ref, code: 'x', reload }), undefined);
        assert.deepStrictEqual([asked, reported, updates().length], [['f.md'], ['path.not_found'], 1]);
    });

    test('another not_serializable reason does not fall back to update', async () => {
        eng().serve('Snippets/solo.md', SINGLE);
        eng().fake.on('artifact.patch', () => ({ error: { code: 'artifact.not_serializable', params: { reason: 'other' } } }));
        const o = await open('Snippets/solo.md', { kind: 'single' });
        assert.strictEqual(await write(o.artifact, { kind: 'single' }, 'x'), undefined);
        assert.strictEqual(updates().length, 0);
        assert.deepStrictEqual(reported, ['artifact.not_serializable']);
    });

    test('a failed read is reported once and nothing is sent', async () => {
        eng().serve('Snippets/solo.md', SINGLE);
        const o = await open('Snippets/solo.md', { kind: 'single' });
        eng().fake.on('artifact.read', () => ({ error: { code: 'path.not_found', params: { path: 'Snippets/solo.md' } } }));
        assert.strictEqual(await write(o.artifact, { kind: 'single' }, 'x'), undefined);
        assert.deepStrictEqual(reported, ['path.not_found']);
        assert.strictEqual(patches().length, 0);
    });

    test('an error that is no EngineRequestError is logged, not thrown', async () => {
        eng().serve('Snippets/solo.md', SINGLE);
        const o = await open('Snippets/solo.md', { kind: 'single' });
        notes.toParsed = () => { throw new Error('boom'); };
        assert.strictEqual(await write(o.artifact, { kind: 'single' }, 'x'), undefined);
        assert.deepStrictEqual(lines, ['[persistBlockCode] failed: boom']);
        assert.deepStrictEqual(reported, []);
    });

    test('an artifact without a ref sends nothing', async () => {
        eng().serve('Snippets/solo.md', SINGLE);
        const { artifact } = await open('Snippets/solo.md', { kind: 'single' });
        const sent = eng().fake.received.length;
        assert.strictEqual(await write({ ...artifact, ref: undefined }, { kind: 'single' }, 'x'), undefined);
        assert.strictEqual(eng().fake.received.length, sent);
        assert.deepStrictEqual(lines, ['[persistBlockCode] artifact carries no engine hash']);
    });
});
