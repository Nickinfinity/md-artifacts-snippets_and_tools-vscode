import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { EngineRequestError, MdaClientFactory, type LogSink, type MdaClient, type RequestPort } from 'md-artifacts-client-lib-ts/core';
import { toParsedArtifactFile } from '../src/engine/adapt.js';
import { toEngineModel } from '../src/engine/model.js';
import { artifactToFormModel } from '../src/commands/create-prefill.helpers.js';
import { editPayloadToModel } from '../src/services/varset.service.js';
import { recordedSource } from './recorded.js';
import type { VarsEditPayload } from '../src/types/varset.types.js';
import { pruneVarsForSave } from '../src/ui/panels/artifactForm/panel.helpers.js';
import type { ArtifactFormModel } from '../src/types/artifact-form.types.js';
import { ARTIFACTS } from '../src/types/constants.js';
import { FakeEngine, RecordingNotifier } from './fake-engine.js';
import type { EngineMethod, EngineModel, EngineParams, EngineResult } from '../src/types/engine.types.js';
import { performInsert, type DeliveryIO } from '../src/ui/panels/artifactPicker/preview.insert.js';

/**
 * One client on the pinned binary, its config in a temp folder of its own.
 *
 * Pattern: Facade (test fixture)
 *
 * @example
 * const smoke = new SmokeEngine();
 */
class SmokeEngine {
    /** Every line the client logged. */
    readonly lines: string[] = [];
    private client: MdaClient | undefined;
    private port: RequestPort | undefined;
    private config = '';
    private saved: string | undefined;

    /**
     * Builds a client on `MDA_BIN` and selects the vault.
     *
     * @param vault - The vault folder.
     * @returns Resolves when the engine holds the vault.
     * @example
     * await smoke.start('/tmp/vault');
     */
    async start(vault: string): Promise<void> {
        // `select` stores the default vault there: never in the user's own config.
        this.config = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-smoke-config-'));
        this.saved = process.env['MDA_CONFIG_DIR'];
        process.env['MDA_CONFIG_DIR'] = this.config;
        const log: LogSink = { write: line => { this.lines.push(line); } };
        this.client = new MdaClientFactory({
            enginePath: process.env['MDA_BIN'] ?? '', searchPath: process.env['PATH'], platform: process.platform,
            debug: 'off', requiredKinds: ARTIFACTS.map(a => a.type), log,
        }).create();
        await this.client.vault.select(vault, { createDefaults: false });
        this.port = this.client.use({ create: port => port });
    }

    /**
     * Sends one raw request.
     *
     * @param method - The op.
     * @param params - Its params.
     * @returns The reply of the engine.
     * @example
     * await smoke.request('artifact.read', { path: 'Snippets/a.md' });
     */
    request<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
        assert.ok(this.port, 'start() first');
        return this.port.request(method, params as object) as Promise<EngineResult<M>>;
    }

    /**
     * Ends the engine and restores the environment.
     *
     * @example
     * smoke.dispose();
     */
    dispose(): void {
        this.client?.dispose();
        this.client = this.port = undefined;
        if (!this.config) { return; }
        if (this.saved === undefined) { delete process.env['MDA_CONFIG_DIR']; } else { process.env['MDA_CONFIG_DIR'] = this.saved; }
        fs.rmSync(this.config, { recursive: true, force: true });
        this.config = '';
    }
}

suite('engine smoke (real binary)', () => {
    let tmp = '';
    const smoke = new SmokeEngine();
    teardown(() => {
        smoke.dispose();
        if (tmp) { fs.rmSync(tmp, { recursive: true, force: true }); tmp = ''; }
    });

    test('artifact.read hello.md through the real mda', async function () {
        this.timeout(15_000);
        if (!process.env['MDA_BIN']) {
            console.warn('ENGINE SMOKE SKIPPED: set MDA_BIN to the pinned v0.14.0 mda binary');
            this.skip();
        }

        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-smoke-'));
        fs.cpSync(path.join(__dirname, '../../test/fixtures/engine/smoke-vault'), tmp, { recursive: true });
        fs.mkdirSync(path.join(tmp, '.obsidian'));

        await smoke.start(tmp);
        const art = await smoke.request('artifact.read', { path: 'Snippets/hello.md' });
        assert.deepStrictEqual(art.vars[0], { name: 'VK-greeting', defaultValue: 'marker-7f3a' });
        assert.ok(smoke.lines.some(l => l.startsWith('engine 0.14.0, protocol 2.')), smoke.lines.join('\n'));
    });

    // W-UI a: the form path over a real 2-region flagged file changes only the edited field.
    test('form-path update of a flagged AIPrompt is byte-identical except the title', async function () {
        this.timeout(15_000);
        if (!process.env['MDA_BIN']) {
            console.warn('ENGINE SMOKE SKIPPED: set MDA_BIN to the pinned v0.14.0 mda binary');
            this.skip();
        }
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-smoke-'));
        fs.mkdirSync(path.join(tmp, '.obsidian'));
        fs.mkdirSync(path.join(tmp, 'AIPrompts'));
        const file = path.join(tmp, 'AIPrompts', 'w.md');
        fs.writeFileSync(file, REFACTOR);
        await smoke.start(tmp);
        const save = async (title?: string): Promise<void> => {
            const read = toParsedArtifactFile(await smoke.request('artifact.read', { path: 'AIPrompts/w.md' }), tmp);
            // the webview posts a complete model; the prefill is Partial only by type
            const m = { ...artifactToFormModel(read), ...(title === undefined ? {} : { title }) } as ArtifactFormModel;
            await smoke.request('artifact.update', {
                path: read.relPath, expectedHash: read.hash,
                model: toEngineModel({ ...m, blocks: pruneVarsForSave(m.blocks) }, read),
            });
        };
        await save();
        assert.strictEqual(fs.readFileSync(file, 'utf8'), REFACTOR, 'an unchanged save altered the bytes');
        await save('W2');
        assert.strictEqual(fs.readFileSync(file, 'utf8'), REFACTOR.replace('title: W', 'title: W2'));
    });
    // W7 T7.1: C1 controls (U+0080, U+009B, U+009F) in a body or a typed value are the engine's `containsEscape`;
    // the extension refuses on that flag alone. The body half is green before the change (the engine already flags C1).
    test('🔒 C1 in a body or a typed value: engine flags containsEscape, performInsert sends nothing', async function () {
        this.timeout(30_000);
        if (!process.env['MDA_BIN']) {
            console.warn('ENGINE SMOKE SKIPPED: set MDA_BIN to the pinned v0.14.0 mda binary');
            this.skip();
        }
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-smoke-'));
        fs.cpSync(path.join(__dirname, '../../test/fixtures/engine/smoke-vault'), tmp, { recursive: true });
        fs.mkdirSync(path.join(tmp, '.obsidian'));
        await smoke.start(tmp);
        const toasts: string[] = [];
        let terminals = 0, confirms = 0;
        const sent: string[] = [];
        const io: DeliveryIO = {
            terminal: () => { terminals++; return { sendText: (t: string) => { sent.push(t); }, show: () => undefined }; },
            showWarning: () => undefined, writeClipboard: () => Promise.resolve(), showInfo: () => undefined,
        };
        // The refusal toast and any question of `performInsert` go through the bridge.
        const handle = new FakeEngine().connect({
            notifier: new RecordingNotifier(toasts), confirm: { ask: () => { confirms++; return Promise.resolve(true); } },
        });
        try {
            const render = (code: string, value: string) =>
                smoke.request('artifact.render', { path: 'Snippets/hello.md', code, values: { 'VK-greeting': value } });
            for (const c1 of ['\u0080', '\u009b', '\u009f']) {
                for (const [where, r] of [['body', await render(`echo ${c1}`, 'x')], ['value', await render('echo <VK-greeting>', c1)]] as const) {
                    const label = `U+${c1.charCodeAt(0).toString(16)} in ${where}`;
                    assert.strictEqual(r.containsEscape, true, label);
                    await performInsert(undefined, 'Command', r, 'editor', io);
                    assert.deepStrictEqual(sent, [], label);
                    assert.strictEqual(terminals, 0, label);
                    assert.strictEqual(confirms, 0, label);
                }
            }
            assert.strictEqual(toasts.length, 6, 'one refusal toast per attempt');
            for (const ok of ['a\tb', 'a\nb', 'a\r\nb']) {
                assert.strictEqual((await render(ok, 'x')).containsEscape, false, JSON.stringify(ok));
            }
        } finally { handle.dispose(); }
    });
    // W5 T5.6: the editor's TS content guards are gone; each removed rule is the engine's refusal and writes nothing.
    test('the var-set editor rules the panel no longer checks are refused by the engine, file bytes unchanged', async function () {
        this.timeout(30_000);
        if (!process.env['MDA_BIN']) {
            console.warn('ENGINE SMOKE SKIPPED: set MDA_BIN to the pinned v0.14.0 mda binary');
            this.skip();
        }
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-smoke-'));
        fs.mkdirSync(path.join(tmp, '.obsidian'));
        fs.mkdirSync(path.join(tmp, 'Variables'));
        const file = path.join(tmp, 'Variables', 'flat.md');
        const bytes = recordedSource('ve-flat');
        fs.writeFileSync(file, bytes);
        await smoke.start(tmp);
        const pairs: [string, string][] = [['VK-host', 'localhost']];
        const cases: [string, VarsEditPayload['subSets'], string][] = [
            ['heading with a newline', [{ heading: 'A\nB', description: '', pairs }], 'artifact.unrepresentable'],
            ['description line ```', [{ heading: 'A', description: 'x\n```\ny', pairs }], 'artifact.unrepresentable'],
            ['description line "## "', [{ heading: 'A', description: 'x\n## Evil', pairs }], 'artifact.unrepresentable'],
            ['two empty headings', [{ heading: '', pairs }, { heading: '', pairs }], 'artifact.unrepresentable'],
            ['variable name with "="', [{ heading: '', pairs: [['VK-a=b', 'x']] }], 'vks.bad_key'],
        ];
        for (const [label, subSets, code] of cases) {
            const read = toParsedArtifactFile(await smoke.request('artifact.read', { path: 'Variables/flat.md' }), tmp);
            const model = toEngineModel(editPayloadToModel({ title: 'Flat', description: '', tags: [], subSets }, read), read);
            await assert.rejects(
                smoke.request('artifact.update', { path: read.relPath, expectedHash: read.hash, model }),
                (e: unknown) => e instanceof EngineRequestError && e.data.code === code,
                label,
            );
            assert.strictEqual(fs.readFileSync(file, 'utf8'), bytes, `${label}: the file was written`);
        }
    });

    // W8b T8b.4: the engine maps a captured editor languageId to the form's language id (the engine owns the table).
    test('artifact.prefill maps a captured editor language through the real mda', async function () {
        this.timeout(15_000);
        if (!process.env['MDA_BIN']) {
            console.warn('ENGINE SMOKE SKIPPED: set MDA_BIN to the pinned v0.14.0 mda binary');
            this.skip();
        }
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-smoke-'));
        fs.cpSync(path.join(__dirname, '../../test/fixtures/engine/smoke-vault'), tmp, { recursive: true });
        fs.mkdirSync(path.join(tmp, '.obsidian'));
        await smoke.start(tmp);
        for (const [languageId, expected] of [['css', 'css'], ['scss', 'scss'], ['typescriptreact', 'tsx'], ['plaintext', 'plaintext']] as const) {
            const m: EngineModel = await smoke.request('artifact.prefill', { source: 'selection', type: 'Snippet', text: 'a{}', languageId });
            assert.strictEqual(m.blocks?.[0]?.language, expected, languageId);
        }
    });
});

/** Canonical 2-region flagged AIPrompt: notes, `***` rules, a `yaml VKs` fence (tags block list, last). */
const REFACTOR = [
    '---', 'artifactType: AIPrompt', 'title: W', 'tags:', '  - a', '---', '',
    'Intro notes.', '',
    '%%oa:start First%%', '***', 'Do <VK-x> now.', '***', '%%oa:end%%', '',
    'Between notes.', '',
    '%%oa:start Second%%', 'Then done.', '%%oa:end%%', '',
].join('\n');
