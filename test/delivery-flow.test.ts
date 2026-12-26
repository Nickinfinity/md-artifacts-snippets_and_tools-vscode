import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { EngineRequestError } from 'md-artifacts-client-lib-ts/core';
import { RenderingFeature, type RenderResult } from 'md-artifacts-client-lib-ts/features/rendering';
import { CLIENT_MESSAGES, MessageCatalog, type Notifier } from 'md-artifacts-client-lib-ts/vscode';
import { RENDERING_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/rendering';
import { BlockLocator } from '../src/delivery/block-locator.js';
import { CopyToClipboard } from '../src/delivery/copy-to-clipboard.js';
import type { DeliveryAction, DeliveryTarget } from '../src/delivery/delivery-action.js';
import { DeliveryFlow, type DeliveryRequest } from '../src/delivery/delivery-flow.js';
import { InsertAtCursor } from '../src/delivery/insert-at-cursor.js';
import { VariablesSnapshot } from '../src/delivery/variables-snapshot.js';
import type { Clipboard } from '../src/ports/clipboard.js';
import type { EngineArtifact, Rendered } from '../src/types/engine.types.js';
import { FakeArtifacts, FakeEngine } from './fake-engine.js';

/** Insert and Copy render through `artifact.render`; what the flow shows and in which order it delivers. */

const CASES = path.join(__dirname, '../../test/fixtures/engine/op-cases/artifact.render');
const caseJson = (n: string): { params: Record<string, unknown>; expect: Rendered } => JSON.parse(fs.readFileSync(path.join(CASES, `${n}.json`), 'utf8'));
const NO_EDITOR: DeliveryTarget = { type: 'Snippet', editor: undefined };

suite('DeliveryFlow / InsertAtCursor / CopyToClipboard', () => {
    const catalog = new MessageCatalog([CLIENT_MESSAGES, RENDERING_MESSAGES]);
    let fake: FakeEngine;
    let log: string[], warnings: string[], infos: string[], clip: string[], reports: string[];
    let delivered: RenderResult[];

    // The messages never close: a flow that awaited one would hang.
    const open = (): Promise<undefined> => new Promise<undefined>(() => undefined);
    const notifier: Notifier = {
        error: open,
        warning: m => { log.push('warning'); warnings.push(m); return open(); },
        info: m => { infos.push(m); return open(); },
    };
    const clipboard: Clipboard = { read: () => Promise.resolve(''), write: t => { clip.push(t); return Promise.resolve(); } };
    const action: DeliveryAction = { deliver: r => { log.push('deliver'); delivered.push(r); return Promise.resolve(); } };

    const flow = (): DeliveryFlow => new DeliveryFlow(
        new RenderingFeature().create(fake), new BlockLocator(new FakeArtifacts(fake).gateway()), catalog, notifier,
        { report: (e: EngineRequestError) => { reports.push(e.data.code); } },
    );
    const request = (over: Partial<DeliveryRequest> = {}): DeliveryRequest =>
        ({ path: 'Snippets/hello.md', code: 'hi <VK-name>', block: { kind: 'single' }, values: {}, target: NO_EDITOR, ...over });
    const renders = (): { params: unknown }[] => fake.received.filter(r => r.method === 'artifact.render');
    const reads = (): unknown[] => fake.received.filter(r => r.method === 'artifact.read');
    const reply = (output: string, containsEscape = false): void => {
        fake.on('artifact.render', () => { log.push('render'); return { result: { output, warnings: [], containsEscape } }; });
    };
    const fail = (): void => { fake.on('artifact.render', () => ({ error: { code: 'path.not_found', params: { path: 'x' } } })); };
    const copy = (over: Partial<DeliveryRequest> = {}): Promise<void> => flow().run(request(over), new CopyToClipboard(clipboard, notifier));

    setup(() => { fake = new FakeEngine(); log = []; warnings = []; infos = []; clip = []; reports = []; delivered = []; });

    test('with no editor, insert warns and the clipboard is not written', async () => {
        reply('out');
        const before = await vscode.env.clipboard.readText();
        await flow().run(request(), new InsertAtCursor(notifier));
        assert.deepStrictEqual(warnings, [vscode.l10n.t('MD Artifacts: No editor open to insert into. Use Copy instead.')]);
        assert.strictEqual(await vscode.env.clipboard.readText(), before);
    });

    test('order: render, warning, rendered, deliver; rendered runs once', async () => {
        const c = caseJson('ok_unknown');
        fake.on('artifact.render', () => { log.push('render'); return { result: c.expect }; });
        await flow().run(request(), action, () => { log.push('rendered'); });
        assert.deepStrictEqual(log, ['render', 'warning', 'rendered', 'deliver']);
    });

    test('a failed render calls neither rendered nor deliver', async () => {
        fail();
        await flow().run(request(), action, () => { log.push('rendered'); });
        assert.deepStrictEqual(log, []);
    });

    test('warnings ⇒ one joined toast, result still returned', async () => {
        const c = caseJson('ok_unknown');
        fake.on('artifact.render', () => ({ result: c.expect }));
        await flow().run(request(), action);
        assert.deepStrictEqual(warnings, [c.expect.warnings.map(w => catalog.warning(w)).join('\n')]);
        assert.deepStrictEqual(delivered.map(r => r.text), [c.expect.output]);
    });

    test('errors: path.not_found ⇒ nothing delivered, one report', async () => {
        fail();
        await flow().run(request(), action);
        assert.deepStrictEqual(reports, ['path.not_found']);
        assert.strictEqual(delivered.length, 0);
    });

    test('a failed read for a heading is reported once and sends no render', async () => {
        fake.on('artifact.read', () => ({ error: { code: 'path.not_found', params: { path: 'x' } } }));
        await flow().run(request({ block: { kind: 'multi', heading: 'Two' } }), action);
        assert.deepStrictEqual(reports, ['path.not_found']);
        assert.strictEqual(renders().length, 0);
    });

    test('what is no engine error is thrown on, from the render and from the delivery, unreported', async () => {
        const broken = new DeliveryFlow(
            { note: () => Promise.reject(new TypeError('boom')) } as never, undefined as never, catalog, notifier,
            { report: () => { reports.push('x'); } },
        );
        await assert.rejects(broken.run(request(), action), TypeError);
        reply('o');
        await assert.rejects(flow().run(request(), { deliver: () => Promise.reject(new TypeError('late')) }), /late/);
        assert.deepStrictEqual(reports, []);
    });

    test('params: single has no block key; typed values pass raw; hostile keys dropped', async () => {
        const c = caseJson('ok_code');
        reply(c.expect.output);
        await flow().run(request({ values: new VariablesSnapshot({ 'VK-name': 'bob' }).typed() }), action);
        assert.deepStrictEqual(renders()[0].params, c.params);
        assert.strictEqual(reads().length, 0);

        const read = { filePath: 'AIAgentsConf/multi.md', fileName: 'multi', frontmatter: { artifactType: 'AIAgentsConfig' }, code: '', vars: [], hash: 'h',
            blocks: [{ heading: 'One', description: '', code: 'a', vars: [] }, { heading: 'Two', description: '', code: 'b', vars: [] }] } as unknown as EngineArtifact;
        fake.on('artifact.read', () => ({ result: read }));
        await flow().run(request({ path: 'AIAgentsConf/multi.md', block: { kind: 'multi', heading: 'Two' } }), action);
        assert.strictEqual((renders()[1].params as { block: number }).block, 1);

        // A heading that is gone: the request goes out without a block, the engine answers.
        await flow().run(request({ path: 'AIAgentsConf/multi.md', block: { kind: 'multi', heading: 'Gone' } }), action);
        assert.ok(!('block' in (renders()[2].params as object)));

        await flow().run(request({ values: new VariablesSnapshot(JSON.parse('{"VK-name":"","__proto__":"x","n":1}')).typed() }), action);
        assert.deepStrictEqual((renders()[3].params as { values: unknown }).values, { 'VK-name': '' });
    });

    test('🔒 staged ESC rides params.code verbatim; extension has no ESC scan of its own', async () => {
        reply('E\x1b[0m');
        await flow().run(request({ code: 'a\x1b[31mb' }), action);
        assert.strictEqual((renders()[0].params as { code: string }).code, 'a\x1b[31mb');
        assert.deepStrictEqual(delivered.map(r => r.text), ['E\x1b[0m'], 'only the engine flag judges a text');
    });

    test('editor target + containsEscape ⇒ output is inserted', async () => {
        const doc = await vscode.workspace.openTextDocument({ content: '', language: 'plaintext' });
        const editor = await vscode.window.showTextDocument(doc);
        reply('E\x1b[0m', true);
        await flow().run(request({ target: { type: 'Snippet', editor } }), new InsertAtCursor(notifier));
        assert.strictEqual(doc.getText(), 'E\x1b[0m');
        assert.deepStrictEqual(warnings, []);
    });

    test('Copy: clipboard gets the engine output verbatim, one info', async () => {
        reply('ENGINE-OUT');
        await copy({ values: { 'VK-name': 'bob' } });
        assert.deepStrictEqual(clip, ['ENGINE-OUT']);
        assert.deepStrictEqual(infos, [vscode.l10n.t('MD Artifacts: Copied to clipboard.')]);
    });

    test('Copy: warning toast and clipboard still written', async () => {
        const c = caseJson('ok_unknown');
        fake.on('artifact.render', () => ({ result: c.expect }));
        await copy();
        assert.strictEqual(warnings.length, 1);
        assert.deepStrictEqual(clip, [c.expect.output]);
    });

    test('Copy: engine error ⇒ no clipboard, no info, one toast', async () => {
        fail();
        await copy();
        assert.strictEqual(clip.length, 0);
        assert.strictEqual(infos.length, 0);
        assert.strictEqual(reports.length, 1);
    });

    test('Copy: staged msg.code is what params.code carries', async () => {
        reply('o');
        await copy({ code: 'STAGED' });
        assert.strictEqual((renders()[0].params as { code: string }).code, 'STAGED');
    });

    test('Copy: a rejected clipboard write shows no notice and rejects', async () => {
        reply('o');
        const refusing: Clipboard = { read: clipboard.read, write: () => Promise.reject(new Error('refused')) };
        await assert.rejects(flow().run(request(), new CopyToClipboard(refusing, notifier)), /refused/);
        assert.deepStrictEqual(infos, []);
    });
});
