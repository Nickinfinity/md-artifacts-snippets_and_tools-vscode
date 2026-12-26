import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { GuardedWrite, LANGUAGE_TABLES, LanguageCatalog, NoteRef } from 'md-artifacts-client-lib-ts/core';
import { RenderingFeature } from 'md-artifacts-client-lib-ts/features/rendering';
import { CLIENT_MESSAGES, ErrorPresenter, MessageCatalog } from 'md-artifacts-client-lib-ts/vscode';
import { RENDERING_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/rendering';
import { BlockLocator } from '../src/delivery/block-locator.js';
import { CreateFile, type CreateFileRequest } from '../src/delivery/create-file.js';
import { DestinationPicker } from '../src/delivery/destination-picker.js';
import { OutputFileName } from '../src/delivery/output-file-name.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { VsCollisionPrompt, type CollisionChoice } from '../src/ports/collision-prompt.js';
import { VsDocumentOpener } from '../src/ports/document-opener.js';
import { VsInputPrompt } from '../src/ports/input-prompt.js';
import { ARTIFACTS } from '../src/types/constants.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import type { EngineArtifact, EngineErrorData } from '../src/types/engine.types.js';
import { FakeArtifacts, FakeEngine, RecordingNotifier } from './fake-engine.js';

/**
 * T3.8 — Create File sends `artifact.write_file`; every rule (naming, containment, existing file)
 * is the engine's. Sinks asserted: requests received, prompts shown, the temp workspace's listing.
 */

const CASES = path.join(__dirname, '../../test/fixtures/engine/op-cases/artifact.write_file');
const caseJson = (n: string): { params: Record<string, string> } => JSON.parse(fs.readFileSync(path.join(CASES, `${n}.json`), 'utf8'));

/** A Template as the navigator holds it after a read. */
function template(over: Partial<ParsedArtifactFile> = {}): ParsedArtifactFile {
    return {
        filePath: '/v/Templates/component.md', fileName: 'component', relativePath: 'component.md',
        frontmatter: { artifactType: 'Template' }, code: 'x <VK-a>', vars: [], blocks: [],
        ref: new NoteRef('Templates/component.md', 'h1'), ...over,
    } as ParsedArtifactFile;
}

/**
 * `CreateFile` over the fake engine, with scripted answers in place of the user.
 *
 * Pattern: Facade (test double)
 *
 * @example
 * const bench = new Bench(wsUri);
 */
class Bench {
    readonly fake = new FakeEngine();
    readonly toasts: string[] = [];
    /** The value each name question started with. */
    readonly asked: (string | undefined)[] = [];
    readonly boxes: vscode.InputBoxOptions[] = [];
    readonly opened: string[] = [];
    names: (string | undefined)[] = ['Button.tsx', 'Other.tsx'];
    collisions = 0;
    /** The file of each reload question. */
    readonly reloads: string[] = [];
    readonly rendering = new RenderingFeature().create(this.fake);
    readonly artifacts = new FakeArtifacts(this.fake).gateway();
    collisionAnswer: CollisionChoice | undefined;
    /** What the clicked place resolves to. */
    picked: vscode.Uri | undefined;
    readonly create: CreateFile;

    /**
     * @param workspaceFolder - The folder every place is said to belong to.
     * @example
     * new Bench(vscode.Uri.file('/w'));
     */
    constructor(workspaceFolder: vscode.Uri) {
        const notifier = new RecordingNotifier(this.toasts);
        const errors = new ErrorPresenter(notifier, new MessageCatalog([CLIENT_MESSAGES, RENDERING_MESSAGES]), 'hint', () => undefined);
        this.create = new CreateFile({
            rendering: this.rendering,
            writes: new GuardedWrite({ askReload: async name => { this.reloads.push(name); return false; }, askOverwrite: async () => false }, errors),
            blocks: new BlockLocator(this.artifacts),
            errors,
            notifier,
            destinations: new DestinationPicker(
                { folderOf: async () => this.picked, browse: async () => undefined },
                { ask: async () => undefined },
                { workspaceFolders: undefined, getWorkspaceFolder: () => ({ uri: workspaceFolder, name: 'w', index: 0 }) },
            ),
            names: new OutputFileName(new KindPresenter(ARTIFACTS), new LanguageCatalog(LANGUAGE_TABLES)),
            input: new VsInputPrompt({
                showInputBox: async (options?: vscode.InputBoxOptions) => {
                    this.boxes.push(options ?? {});
                    this.asked.push(options?.value);
                    return this.names[this.asked.length - 1];
                },
            }),
            collisions: { ask: async () => { this.collisions++; return this.collisionAnswer; } },
            documents: { open: async uri => { this.opened.push(uri.fsPath); } },
        });
        this.fake.on('artifact.write_file', p => ({ result: this.written(path.posix.join((p as { destDir: string }).destDir, (p as { fileName: string }).fileName)) }));
    }

    /**
     * @param file - The path of the reply.
     * @returns A whole `artifact.write_file` reply.
     * @example
     * bench.written('a.ts');
     */
    written(file: string): object { return { path: file, hash: 'new', warnings: [], containsEscape: false }; }

    /**
     * @returns The `artifact.write_file` requests so far.
     * @example
     * bench.writes().length;
     */
    writes(): { params: Record<string, unknown> }[] {
        return this.fake.received.filter(r => r.method === 'artifact.write_file') as { params: Record<string, unknown> }[];
    }

    /**
     * Creates from a template.
     *
     * @param destDir - A pinned folder, or `undefined` to resolve one.
     * @param over - What differs from the usual request.
     * @returns How it ended.
     * @example
     * await bench.run(wsUri, { openAfterWrite: true });
     */
    run(destDir: vscode.Uri | undefined, over: Partial<CreateFileRequest> = {}) {
        return this.create.run({ note: template(), code: 'x <VK-a>', values: { 'VK-a': '1' }, destDir, destUri: undefined, openAfterWrite: false, ...over });
    }
}

suite('Create File → artifact.write_file', () => {
    let bench: Bench;
    let ws: string;
    let wsUri: vscode.Uri;

    setup(() => {
        ws = fs.mkdtempSync(path.join(os.tmpdir(), 'create-file-engine-'));
        wsUri = vscode.Uri.file(ws);
        bench = new Bench(wsUri);
    });
    teardown(() => { fs.rmSync(ws, { recursive: true, force: true }); });

    test('🔒 workspaceRoot is the workspace folder fsPath; destDir is POSIX-relative', async () => {
        fs.mkdirSync(path.join(ws, 'out', 'deep'), { recursive: true });
        const r = await bench.run(vscode.Uri.file(path.join(ws, 'out', 'deep')));
        assert.strictEqual(r.kind, 'written');
        assert.strictEqual(bench.writes().length, 1);
        assert.strictEqual(bench.writes()[0].params['workspaceRoot'], ws);
        assert.strictEqual(bench.writes()[0].params['destDir'], 'out/deep');
        assert.strictEqual(bench.writes()[0].params['path'], 'Templates/component.md');
        assert.deepStrictEqual(bench.writes()[0].params['values'], { 'VK-a': '1' });
    });

    test('dest === workspace root ⇒ destDir "" and one write_file', async () => {
        const r = await bench.run(wsUri);
        assert.strictEqual(r.kind, 'written');
        assert.strictEqual(bench.writes().length, 1);
        assert.strictEqual(bench.writes()[0].params['destDir'], '');
    });

    test('multi-block agent config, block 2 ⇒ write_file.block === 1', async () => {
        const rel = 'AIAgentsConf/multi.md';
        const read = { filePath: rel, fileName: 'multi', relativePath: 'multi.md', frontmatter: { artifactType: 'AIAgentsConfig' }, code: '', vars: [], hash: 'h',
            blocks: [{ heading: 'One', description: '', code: 'a', vars: [] }, { heading: 'Two', description: '', code: 'b', vars: [] }] } as unknown as EngineArtifact;
        bench.fake.on('artifact.read', () => ({ result: read }));
        const r = await bench.run(wsUri, { note: template({ ref: new NoteRef(rel, 'h1'), frontmatter: { artifactType: 'AIAgentsConfig', target: 'CLAUDE.md' } }), block: { kind: 'multi', heading: 'Two' } });
        assert.strictEqual(r.kind, 'written');
        assert.strictEqual(bench.writes()[0].params['block'], 1);
    });

    test('🔒 hostile name: naming.path_injection ⇒ one write_file, no re-prompt, workspace listing unchanged', async () => {
        const err: EngineErrorData = { code: 'naming.path_injection', params: { field: 'fileName' } };
        bench.fake.on('artifact.write_file', () => ({ error: err }));
        const before = fs.readdirSync(ws);
        const r = await bench.run(wsUri);
        assert.notStrictEqual(r.kind, 'written');
        assert.strictEqual(bench.writes().length, 1, 'exactly one write_file');
        assert.strictEqual(bench.asked.length, 1, 'zero re-prompts');
        assert.strictEqual(bench.collisions, 0);
        assert.deepStrictEqual(fs.readdirSync(ws), before);
        assert.strictEqual(bench.toasts.length, 1, 'the W1 toast, once');
    });

    test('file.exists{actual} + Overwrite ⇒ second write_file carries expectedHash: actual', async () => {
        const actual = caseJson('ok_overwrite').params['expectedHash'];
        let n = 0;
        bench.fake.on('artifact.write_file', p => (n++ === 0
            ? { error: { code: 'file.exists', params: { path: 'Button.tsx', actual } } }
            : { result: { ...bench.written('Button.tsx'), echo: p } }));
        bench.collisionAnswer = 'overwrite';
        const r = await bench.run(wsUri);
        assert.strictEqual(r.kind, 'written');
        assert.strictEqual(bench.writes().length, 2);
        assert.strictEqual(bench.writes()[0].params['expectedHash'], undefined);
        assert.strictEqual(bench.writes()[1].params['expectedHash'], actual);
    });

    test('file.exists + Cancel ⇒ no second write_file', async () => {
        bench.fake.on('artifact.write_file', () => ({ error: { code: 'file.exists', params: { actual: 'a' } } }));
        const r = await bench.run(wsUri);
        assert.strictEqual(r.kind, 'cancelled');
        assert.strictEqual(bench.writes().length, 1);
    });

    test('🔒 destination outside the workspace ⇒ zero write_file', async () => {
        const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'create-file-outside-'));
        try {
            const r = await bench.run(vscode.Uri.file(outside));
            assert.notStrictEqual(r.kind, 'written');
            assert.strictEqual(bench.writes().length, 0);
        } finally { fs.rmSync(outside, { recursive: true, force: true }); }
    });

    test('W3-c: a staged code edit ⇒ zero write_file; an unedited preview ⇒ exactly one', async () => {
        const edited = await bench.run(wsUri, { code: 'x <VK-a> edited' });
        assert.notStrictEqual(edited.kind, 'written');
        assert.strictEqual(bench.writes().length, 0);
        assert.strictEqual(bench.asked.length, 0, 'refused before any prompt');
        const plain = await bench.run(wsUri);
        assert.strictEqual(plain.kind, 'written');
        assert.strictEqual(bench.writes().length, 1);
    });

    test('🔒 an engine-returned path that escapes the workspace ⇒ error + toast, nothing opened', async () => {
        bench.fake.on('artifact.write_file', () => ({ result: bench.written('../escape.txt') }));
        const r = await bench.run(wsUri, { values: {}, openAfterWrite: true });
        assert.strictEqual(r.kind, 'error');
        assert.strictEqual(bench.toasts.length, 1);
        assert.deepStrictEqual(bench.opened, []);
    });

    test('🔒 a picked destination outside the workspace ⇒ zero write_file, one message', async () => {
        for (const outside of [path.dirname(ws), `${ws}-sibling`, path.join(ws, '..', 'other')]) {
            bench.picked = vscode.Uri.file(outside);
            assert.strictEqual((await bench.run(undefined, { destUri: wsUri })).kind, 'error', outside);
        }
        assert.strictEqual(bench.writes().length, 0);
        assert.strictEqual(bench.asked.length, 0);
        assert.strictEqual(bench.toasts.length, 3);
    });

    test('no destination ⇒ cancelled; no ref ⇒ error without a message; neither asks', async () => {
        assert.strictEqual((await bench.run(undefined)).kind, 'cancelled');
        assert.strictEqual((await bench.run(wsUri, { note: template({ ref: undefined }) })).kind, 'error');
        assert.deepStrictEqual([bench.asked.length, bench.writes().length, bench.toasts.length], [0, 0, 0]);
    });

    test('🔒 a hostile default name ⇒ one message before the name question', async () => {
        const r = await bench.run(wsUri, { note: template({ frontmatter: { artifactType: 'Template', extension: '../x' } }) });
        assert.strictEqual(r.kind, 'error');
        assert.deepStrictEqual([bench.asked.length, bench.writes().length, bench.toasts.length], [0, 0, 1]);
    });

    test('the written file is opened only when asked; its path is below the workspace', async () => {
        assert.deepStrictEqual(await bench.run(wsUri), { kind: 'written', filePath: path.join(ws, 'Button.tsx') });
        assert.deepStrictEqual(bench.opened, []);
        bench.asked.length = 0;
        await bench.run(wsUri, { openAfterWrite: true });
        assert.deepStrictEqual(bench.opened, [path.join(ws, 'Button.tsx')]);
    });

    test('file.exists + Rename ⇒ asks again seeded with the last name, sends no hash', async () => {
        let n = 0;
        bench.fake.on('artifact.write_file', () => (n++ < 2
            ? { error: { code: 'file.exists', params: { actual: `h${n}` } } }
            : { result: bench.written('c.tsx') }));
        const answers: CollisionChoice[] = ['overwrite', 'rename'];
        bench.names = ['a.tsx', 'c.tsx'];
        Object.defineProperty(bench, 'collisionAnswer', { get: () => answers.shift() });
        assert.strictEqual((await bench.run(wsUri)).kind, 'written');
        assert.deepStrictEqual(bench.asked, ['component', 'a.tsx']);
        assert.deepStrictEqual(bench.writes().map(w => [w.params['fileName'], w.params['expectedHash']]), [['a.tsx', undefined], ['a.tsx', 'h1'], ['c.tsx', undefined]]);
    });

    test('file.exists + Rename dismissed ⇒ cancelled, one write_file', async () => {
        bench.fake.on('artifact.write_file', () => ({ error: { code: 'file.exists', params: { actual: 'a' } } }));
        bench.collisionAnswer = 'rename';
        bench.names = ['a.tsx', undefined];
        assert.strictEqual((await bench.run(wsUri)).kind, 'cancelled');
        assert.strictEqual(bench.writes().length, 1);
    });

    test('file.exists + Overwrite, then file.conflict ⇒ one reload question (D-23), no toast, cancelled', async () => {
        let n = 0;
        const errors: EngineErrorData[] = [{ code: 'file.exists', params: { actual: 'a' } }, { code: 'file.conflict', params: { path: 'Button.tsx' } }];
        bench.fake.on('artifact.write_file', () => ({ error: errors[n++] }));
        bench.collisionAnswer = 'overwrite';
        assert.strictEqual((await bench.run(wsUri)).kind, 'cancelled');
        assert.deepStrictEqual([bench.reloads, bench.writes().length, bench.toasts], [['Button.tsx'], 2, []]);
    });

    test('what is no engine error is thrown on, from the write and from the block read, without a message', async () => {
        bench.rendering.writeFile = () => Promise.reject(new TypeError('write'));
        await assert.rejects(bench.run(wsUri), { name: 'TypeError', message: 'write' });
        bench.artifacts.read = () => Promise.reject(new TypeError('read'));
        bench.asked.length = 0;
        await assert.rejects(bench.run(wsUri, { block: { kind: 'multi', heading: 'Two' } }), { name: 'TypeError', message: 'read' });
        assert.deepStrictEqual(bench.toasts, []);
    });

    test('file.exists without a hash ⇒ no question, one message', async () => {
        bench.fake.on('artifact.write_file', () => ({ error: { code: 'file.exists', params: {} } }));
        assert.strictEqual((await bench.run(wsUri)).kind, 'cancelled');
        assert.deepStrictEqual([bench.collisions, bench.writes().length, bench.toasts.length], [0, 1, 1]);
    });

    test('a heading that is gone sends no block; a failed read is one message and no write', async () => {
        const note = template({ ref: new NoteRef('Templates/component.md', 'h1') });
        const block = { kind: 'multi', heading: 'Gone' } as const;
        assert.strictEqual((await bench.run(wsUri, { note, block })).kind, 'cancelled');
        assert.deepStrictEqual([bench.writes().length, bench.toasts.length], [0, 1]);
        bench.fake.on('artifact.read', () => ({ result: {
            filePath: 'Templates/component.md', fileName: 'component', relativePath: 'component.md',
            frontmatter: { artifactType: 'Template' }, code: '', vars: [], hash: 'h', blocks: [],
        } }));
        bench.asked.length = 0;
        assert.strictEqual((await bench.run(wsUri, { note, block })).kind, 'written');
        assert.strictEqual(bench.writes()[0].params['block'], undefined);
    });
});

suite('Create File — file-name prompt', () => {
    let ws: string;
    let bench: Bench;

    setup(() => {
        ws = fs.mkdtempSync(path.join(os.tmpdir(), 'create-file-naming-'));
        bench = new Bench(vscode.Uri.file(ws));
    });
    teardown(() => { fs.rmSync(ws, { recursive: true, force: true }); });

    test('askFileName shows no validateInput: naming is the engine\'s refusal on write_file', async () => {
        await bench.run(vscode.Uri.file(ws), { note: template({ frontmatter: { artifactType: 'Template', title: 'Button', language: 'tsx' } }) });
        assert.strictEqual(bench.boxes.length, 1, 'showInputBox was called');
        assert.strictEqual(bench.boxes[0].validateInput, undefined);
        assert.strictEqual(bench.boxes[0].value, 'Button.tsx');
        assert.strictEqual(bench.boxes[0].ignoreFocusOut, true);
    });

    test('regression net (green both sides): an engine naming.reserved refusal ⇒ one toast, cancelled, exactly one write_file', async () => {
        bench.names = ['CON'];
        bench.fake.on('artifact.write_file', () => ({ error: { code: 'naming.reserved', params: { name: 'CON' } } }));
        const r = await bench.run(vscode.Uri.file(ws), { values: {} });
        assert.strictEqual(r.kind, 'cancelled');
        assert.strictEqual(bench.toasts.length, 1);
        assert.strictEqual(bench.writes().length, 1);
    });
});

suite('Create File — adapters', () => {
    test('VsCollisionPrompt: a modal with Overwrite and Rename; anything else is no choice', async () => {
        const calls: unknown[][] = [];
        let answer: string | undefined;
        const prompt = new VsCollisionPrompt({ showWarningMessage: (async (...args: unknown[]) => { calls.push(args); return answer; }) as typeof vscode.window.showWarningMessage });
        for (const [picked, choice] of [['Overwrite', 'overwrite'], ['Rename', 'rename'], [undefined, undefined]] as const) {
            answer = picked;
            assert.strictEqual(await prompt.ask('a.ts'), choice);
        }
        assert.deepStrictEqual(calls[0], ['"a.ts" already exists in that folder.', { modal: true }, 'Overwrite', 'Rename']);
    });

    test('VsDocumentOpener: shows the document it opened', async () => {
        const uri = vscode.Uri.file('/w/a.ts');
        const document = {} as vscode.TextDocument;
        const seen: unknown[] = [];
        const opener = new VsDocumentOpener(
            { openTextDocument: (async (at: vscode.Uri) => { seen.push(at); return document; }) as unknown as typeof vscode.workspace.openTextDocument },
            { showTextDocument: (async (shown: vscode.TextDocument) => { seen.push(shown); }) as unknown as typeof vscode.window.showTextDocument },
        );
        await opener.open(uri);
        assert.deepStrictEqual(seen, [uri, document]);
    });
});
