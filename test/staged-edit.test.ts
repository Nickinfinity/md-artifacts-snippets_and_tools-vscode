import * as assert from 'node:assert';
import { GuardedWrite, LANGUAGE_TABLES, LanguageCatalog, SessionVault } from 'md-artifacts-client-lib-ts/core';
import type { ConfirmQuestion } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import { blockAsArtifact } from '../src/app/bridge.services.js';
import { BlockLocator } from '../src/delivery/block-locator.js';
import { FormModelMapper } from '../src/notes/form-model-mapper.js';
import { NoteMapper } from '../src/notes/note-mapper.js';
import { BlockEditSession } from '../src/preview/block-edit-session.js';
import { BlockWriter } from '../src/preview/block-writer.js';
import { StagedEdit } from '../src/preview/staged-edit.js';
import { ScratchEditor } from '../src/shared/scratch-editor.js';
import { ScratchFiles } from '../src/shared/scratch-files.js';
import { VariableMapper } from '../src/shared/variable-mapper.js';
import { VaultPlaces } from '../src/shared/vault-places.js';
import type { BlockRef } from '../src/types/delivery.types.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import { FakeArtifacts } from './fake-engine.js';
import { useVarsEngine, VAULT } from './vars-engine.js';

const MULTI = '---\nartifactType: AIAgentsConfig\ntitle: Multi\n---\n\n## One\n\n```bash\necho one\n```\n\n## Two\n\n```bash\necho 2\n```\n';
const TWO: BlockRef = { kind: 'multi', heading: 'Two' };

suite('staged edits and Overwrite (T5.2)', () => {
    const eng = useVarsEngine();
    let answer: boolean;
    let reload: boolean;
    let questions: ConfirmQuestion[];
    let posted: { command: string; [key: string]: unknown }[];
    let cached: string[];
    let started: unknown[][];
    let lines: string[];
    let current: ParsedArtifactFile | undefined;
    let blockRef: BlockRef;
    let staged: StagedEdit;

    setup(async () => {
        answer = true; reload = false; questions = []; posted = []; cached = []; started = []; lines = []; blockRef = TWO;
        const vault = new SessionVault();
        vault.select(VAULT.fsPath);
        const log = { write: (line: string) => { lines.push(line); } };
        const artifacts = new FakeArtifacts(eng().fake).gateway();
        const variables = new VariableMapper();
        const notes = new NoteMapper(new VaultPlaces(vault, log), variables);
        const writes = new GuardedWrite(
            { askReload: async () => reload, askOverwrite: async () => false },
            { report: () => undefined },
        );
        const writer = new BlockWriter(artifacts, new BlockLocator(artifacts), log, writes, notes, new FormModelMapper(variables));
        eng().serve('AIAgentsConf/multi.md', MULTI);
        eng().fake.on('artifact.patch', p => ({ result: { path: (p as { path: string }).path, hash: 'h2' } }));
        const file = notes.toParsed(await artifacts.read('AIAgentsConf/multi.md'));
        current = blockAsArtifact(file.blocks[1]!, file);
        staged = new StagedEdit(
            {
                getCurrentArtifact: () => current,
                getBlockRef: () => blockRef,
                setCache: uri => { cached.push(uri.fsPath); },
                setCurrentArtifact: artifact => { current = artifact; },
                postMessage: message => { posted.push(message); },
            },
            { start: async (...args) => { started.push(args); } },
            writer,
            { ask: async question => { questions.push(question); assert.strictEqual(sent().length, 0); return answer; } },
            log,
        );
    });

    /** The writes so far. */
    const sent = () => [...eng().calls('artifact.patch'), ...eng().calls('artifact.update')];

    test('Overwrite confirms before writing', async () => {
        await staged.handleOverwrite({ code: 'echo 3' });
        assert.deepStrictEqual(questions, [{
            message: 'Overwrite "multi.md" with these changes?',
            detail: 'The edited block replaces what is currently in the .md file.',
            action: 'Overwrite',
        }]);
        assert.strictEqual(sent().length, 1);
        assert.deepStrictEqual(posted.map(m => m.command), ['overwriteDone']);
        assert.deepStrictEqual(cached, [vscode.Uri.file('/v/AIAgentsConf/multi.md').fsPath]);
        assert.ok(lines.includes('[pane] overwrite → multi'));
    });

    test('the answer to Overwrite is no: no request is sent', async () => {
        answer = false;
        const before = eng().fake.received.length;
        await staged.handleOverwrite({ code: 'echo 3' });
        assert.strictEqual(questions.length, 1);
        assert.strictEqual(eng().fake.received.length, before);
        assert.deepStrictEqual(posted, []);
    });

    test('the heading is gone: neither patch nor update is sent', async () => {
        blockRef = { kind: 'multi', heading: 'Gone' };
        await staged.handleOverwrite({ code: 'echo 3' });
        assert.strictEqual(sent().length, 0);
        assert.deepStrictEqual(posted, []);
        assert.deepStrictEqual(cached, []);
        assert.ok(lines.includes('[persistBlockCode] block not found'));
    });

    test('staged code is shown, reopens in the editor and is written when the message carries none', async () => {
        staged.stageCode('echo staged');
        await staged.handleEditBlock();
        assert.deepStrictEqual(posted, [{ command: 'codeStaged', code: 'echo staged' }]);
        assert.deepStrictEqual(started[0]?.slice(1), [TWO, 'echo staged', 'bash']);
        await staged.handleOverwrite({});
        assert.strictEqual((eng().calls('artifact.patch')[0]?.params as { edit: { code: string } }).edit.code, 'echo staged');
    });

    test('reset drops the staged code', async () => {
        staged.stageCode('echo staged');
        staged.reset();
        await staged.handleOverwrite({});
        assert.strictEqual(questions.length, 0);
    });

    test('conflict then Reload: adopts the file on disk and drops the staged code', async () => {
        reload = true;
        eng().fake.on('artifact.patch', () => ({ error: { code: 'file.conflict', params: { path: 'AIAgentsConf/multi.md' } } }));
        staged.stageCode('echo staged');
        posted = [];
        await staged.handleOverwrite({});
        assert.deepStrictEqual(posted.map(m => m.command), ['fileUpdated']);
        assert.strictEqual(current?.frontmatter.title, 'Two');
        assert.strictEqual(cached.length, 1);
        await staged.handleOverwrite({});
        assert.strictEqual(questions.length, 1, 'the staged code survived the reload');
    });

    test('the expanded editor never writes to the vault itself', async () => {
        const touched: string[] = [], codes: string[] = [];
        let save: ((doc: vscode.TextDocument) => void) | undefined;
        let text = '';
        const fs = {
            createDirectory: async (uri: vscode.Uri) => { touched.push(uri.path); },
            writeFile: async (uri: vscode.Uri) => { touched.push(uri.path); },
            delete: async (uri: vscode.Uri) => { touched.push(uri.path); },
            readDirectory: async () => [],
        };
        const catalog = new LanguageCatalog(LANGUAGE_TABLES);
        const doc = (uri: vscode.Uri) => ({ uri, languageId: 'plaintext', getText: () => text }) as vscode.TextDocument;
        let opened: vscode.Uri | undefined;
        const editor = new ScratchEditor(
            new ScratchFiles(vscode.Uri.file('/storage'), fs),
            catalog,
            { showTextDocument: (async () => undefined) as never },
            {
                openTextDocument: (async (uri: vscode.Uri) => { opened = uri; return doc(uri); }) as never,
                onDidSaveTextDocument: listener => { save = listener; return new vscode.Disposable(() => { save = undefined; }); },
            },
            { getLanguages: async () => ['plaintext'], setTextDocumentLanguage: async d => d },
        );
        const session = new BlockEditSession(editor, catalog, { write: line => { lines.push(line); } }, {
            getCurrentArtifact: () => current, getViewColumn: () => undefined, onCodeStaged: code => { codes.push(code); },
        });
        const before = eng().fake.received.length;
        await session.start(current!, TWO, 'echo 2', 'bash');
        text = 'echo saved';
        save!(doc(opened!));
        await session.teardown();
        assert.deepStrictEqual(codes, ['echo saved']);
        assert.strictEqual(save, undefined, 'the save watcher outlived the session');
        assert.strictEqual(eng().fake.received.length, before);
        assert.ok(touched.length > 0 && touched.every(p => p.startsWith('/storage/blockEdit')), touched.join());
        assert.ok(lines.includes('[blockEdit] save: staged into the preview (not written to disk)'));
    });
});
