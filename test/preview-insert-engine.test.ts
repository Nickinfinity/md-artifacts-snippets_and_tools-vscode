import * as assert from 'node:assert';
import { NoteRef } from 'md-artifacts-client-lib-ts/core';
import { RenderingFeature, type RenderResult } from 'md-artifacts-client-lib-ts/features/rendering';
import { CLIENT_MESSAGES, MessageCatalog } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { DeliveryParts } from '../src/app/bridge.js';
import { kinds } from '../src/app/bridge.services.js';
import { BlockLocator } from '../src/delivery/block-locator.js';
import type { CreateFileRequest, CreateFileResult } from '../src/delivery/create-file.js';
import type { DeliveryAction, DeliveryTarget } from '../src/delivery/delivery-action.js';
import { DeliveryFlow } from '../src/delivery/delivery-flow.js';
import { SendToTerminal } from '../src/delivery/send-to-terminal.js';
import type { BatchOutcome } from '../src/types/multi-index.types.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import { BatchGate } from '../src/ui/panels/artifactPicker/preview.batch.js';
import { PreviewActions, type PreviewActionsCallbacks } from '../src/ui/panels/artifactPicker/preview.actions.js';
import { FakeArtifacts, FakeEngine, RecordingNotifier } from './fake-engine.js';

/**
 * What `PreviewActions` still decides: which action gets the text, when the preview closes, and the
 * settling of a batch. Rendering, sinks and files have their own suites (delivery-flow,
 * send-to-terminal, create-file-engine).
 */

function artifact(type = 'Snippet', over: Partial<ParsedArtifactFile> = {}): ParsedArtifactFile {
    return {
        filePath: '/v/Snippets/hello.md', fileName: 'hello', relativePath: 'hello.md',
        frontmatter: { artifactType: type }, code: 'hi <VK-name>', vars: [], blocks: [],
        ref: new NoteRef('Snippets/hello.md', 'h1'), ...over,
    } as ParsedArtifactFile;
}

suite('Insert / Copy → artifact.render', () => {
    let fake: FakeEngine;
    let log: string[], toasts: string[], sent: string[];
    let files: CreateFileRequest[], created: CreateFileResult;
    let batch: BatchGate;

    const recording = (name: string): DeliveryAction => ({
        deliver: ({ text }: RenderResult, { type }: DeliveryTarget) => { log.push(`${name} ${type} ${text}`); return Promise.resolve(); },
    });
    /** The real flow over the fake engine, with recording actions. */
    const parts = (over: Partial<DeliveryParts> = {}): DeliveryParts => {
        const notifier = new RecordingNotifier(toasts);
        return {
            flow: new DeliveryFlow(new RenderingFeature().create(fake), new BlockLocator(new FakeArtifacts(fake).gateway()),
                new MessageCatalog([CLIENT_MESSAGES]), notifier, { report: e => { toasts.push(e.data.code); } }),
            insert: recording('insert'), terminal: recording('terminal'), copy: recording('copy'),
            createFile: { run: request => { files.push(request); return Promise.resolve(created); } },
            ...over,
        };
    };
    const actions = (a: ParsedArtifactFile, surface: 'editor' | 'terminal' = 'editor', over: Partial<DeliveryParts> = {}): PreviewActions => {
        const bag: PreviewActionsCallbacks = {
            rootFs: '/v', targetEditor: undefined, invocationSurface: surface, batch,
            getCurrentArtifact: () => a, setCurrentArtifact: () => undefined, getBlockRef: () => ({ kind: 'single' }),
            getModeController: () => undefined, setCache: () => undefined, post: () => undefined,
            dispose: () => { log.push('dispose'); }, closePicker: () => { log.push('closePicker'); },
        };
        return new PreviewActions(bag, () => parts(over));
    };
    const requests = (method: string): unknown[] => fake.received.filter(r => r.method === method);
    const settled = (): Promise<void> => new Promise(done => { setTimeout(done, 0); });

    setup(() => {
        log = []; toasts = []; sent = []; files = []; created = { kind: 'cancelled' }; batch = new BatchGate();
        fake = new FakeEngine().on('artifact.render', () => ({ result: { output: 'OUT', warnings: [], containsEscape: false } }));
    });

    test('errors: path.not_found ⇒ undefined + one toast; no engine meta ⇒ no render, no read', async () => {
        fake.on('artifact.render', () => ({ error: { code: 'path.not_found', params: { path: 'Snippets/nope.md' } } }));
        await actions(artifact()).handleInsert({ code: 'x', vars: {} });
        assert.deepStrictEqual(toasts, ['path.not_found']);
        assert.deepStrictEqual(log, [], 'nothing delivered, the preview stays open');

        const bare = artifact();
        delete bare.ref;
        await actions(bare).handleInsert({ code: 'x', vars: {} });
        await actions(bare).handleCopy({ code: 'x', vars: {} });
        assert.strictEqual(requests('artifact.render').length, 1);
        assert.strictEqual(requests('artifact.read').length, 0);
        assert.deepStrictEqual(log, []);
    });

    test('🔒 double-click: one render and one sendText', async () => {
        let release!: () => void;
        const gate = new Promise<void>(res => { release = res; });
        fake.on('artifact.render', async () => { await gate; return { result: { output: 'echo 1', warnings: [], containsEscape: false } }; });
        const terminal = new SendToTerminal({ ask: () => Promise.resolve(true) }, { report: () => undefined }, kinds, {
            target: () => ({ sendText: (text: string) => { sent.push(text); }, show: () => undefined }), hasActive: () => true,
        });
        const preview = actions(artifact('Command'), 'terminal', { terminal });
        const clicks = [preview.handleInsert({ code: 'echo 1', vars: {} }), preview.handleInsert({ code: 'echo 1', vars: {} })];
        release();
        await Promise.all(clicks);
        assert.strictEqual(requests('artifact.render').length, 1);
        assert.deepStrictEqual(sent, ['echo 1']);
    });

    test('🔒 only a type that can reach the terminal gets the terminal action', async () => {
        const rows = [
            ['Snippet', 'terminal', 'insert'], ['Snippet', 'editor', 'insert'], ['Variables', 'terminal', 'insert'],
            ['Command', 'editor', 'terminal'], ['Command', 'terminal', 'terminal'],
            ['AIPrompt', 'editor', 'insert'], ['AIPrompt', 'terminal', 'terminal'],
        ] as const;
        for (const [type, surface, action] of rows) {
            log.length = 0;
            await actions(artifact(type), surface).handleInsert({ code: 'x', vars: {} });
            assert.strictEqual(log.at(-1), `${action} ${type} OUT`, `${type} from the ${surface}`);
        }
    });

    test('Insert closes preview and picker after the render, before the delivery; Copy closes nothing', async () => {
        await actions(artifact()).handleInsert({ code: 'x', vars: {} });
        assert.deepStrictEqual(log, ['dispose', 'closePicker', 'insert Snippet OUT']);
        log.length = 0;
        await actions(artifact()).handleCopy({ code: 'x', vars: {} });
        assert.deepStrictEqual(log, ['copy Snippet OUT']);
    });

    test('the staged code and the typed values are what is rendered; without a code the note\'s own', async () => {
        await actions(artifact()).handleCopy({ code: 'STAGED', vars: { 'VK-name': 'bob' } });
        await actions(artifact()).handleCopy({ vars: {} });
        assert.deepStrictEqual((requests('artifact.render') as { params: unknown }[]).map(r => r.params), [
            { path: 'Snippets/hello.md', code: 'STAGED', values: { 'VK-name': 'bob' } },
            { path: 'Snippets/hello.md', code: 'hi <VK-name>', values: {} },
        ]);
    });

    test('a whole-file type goes to Create File with the defaults filled in; only a written file closes', async () => {
        const note = artifact('Template', { vars: [{ name: 'VK-a', defaultValue: '1' }, { name: 'VK-b', defaultValue: '2' }] });
        await actions(note).handleInsert({ code: note.code, vars: { 'VK-a': 'typed' } });
        await settled();
        assert.strictEqual(requests('artifact.render').length, 0);
        assert.deepStrictEqual(files.map(f => [f.values, f.destDir, f.openAfterWrite]), [[{ 'VK-a': 'typed', 'VK-b': '2' }, undefined, true]]);
        assert.deepStrictEqual(log, []);

        created = { kind: 'written', filePath: '/ws/x.ts' };
        await actions(note).handleInsert({ code: note.code, vars: {} });
        await settled();
        assert.deepStrictEqual(log, ['dispose', 'closePicker']);
    });

    test('a batch step pins the folder, opens no tab, closes nothing and settles: written, or skipped', async () => {
        const note = artifact('Template', { vars: [{ name: 'VK-a', defaultValue: '1' }] });
        const folder = vscode.Uri.file('/ws/src');
        const step = async (result: CreateFileResult): Promise<BatchOutcome> => {
            created = result;
            const outcome = batch.arm(folder);
            await actions(note).handleInsert({ code: note.code, vars: {} });
            return outcome;
        };
        assert.deepStrictEqual(await step({ kind: 'written', filePath: '/ws/src/x.ts' }), { kind: 'written', vars: { 'VK-a': '1' }, filePath: '/ws/src/x.ts' });
        assert.deepStrictEqual(await step({ kind: 'cancelled' }), { kind: 'skipped' });
        assert.deepStrictEqual(await step({ kind: 'error' }), { kind: 'skipped' });
        assert.ok(files.every(f => f.destDir === folder && !f.openAfterWrite));
        assert.deepStrictEqual(log, []);
    });
});
