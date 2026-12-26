import * as assert from 'node:assert';
import { Html } from 'md-artifacts-client-lib-ts/vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ArtifactFormModel } from '../src/types/artifact-form.types.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import type { ApplyChange } from '../src/types/varset.types.js';
import { Golden } from './golden.js';
import { InteractionRecorder, type Incoming, type RecordedPage } from './interaction-recorder.js';
import { resolveNls } from './nls.helpers.js';
import { SpanishTexts } from './spanish-texts.js';
import type { WebviewDom } from './webview-dom-harness.js';

/**
 * Freezes what the user can do on every screen: what each control posts, what each message
 * from the extension changes, and what the manifest offers.
 */

const artifact: ParsedArtifactFile = {
    frontmatter: { title: 'Connect', artifactType: 'Snippet', language: 'bash', description: 'd', tags: ['net'] },
    relativePath: 'Snippets/connect.md', fileName: 'connect', filePath: '/vault/Snippets/connect.md', blocks: [],
    code: 'ssh VK-user at VK-host && run <ok>', vars: [{ name: 'VK-host', defaultValue: 'localhost' }, { name: 'VK-user', defaultValue: '' }],
};

const vars = [{ name: 'VK-host', defaultValue: 'a' }];
const block = { heading: '', description: '', code: 'ssh VK-host', language: 'bash', vars };
const snippet: ArtifactFormModel = { artifactType: 'Snippet', title: 'Demo <a & b>', description: 'd', tags: ['one'], blocks: [block] };
const forms: ReadonlyArray<readonly [string, ArtifactFormModel]> = [
    ['single block', snippet],
    ['two blocks', { ...snippet, blocks: [{ ...block, heading: 'First' }, { ...block, heading: 'Second' }] }],
    ['template', { ...snippet, artifactType: 'Template' }],
    ['agent config', { ...snippet, artifactType: 'AIAgentsConfig' }],
    ['command, locked language', { ...snippet, artifactType: 'Command' }],
    ['prompt, hidden language', { ...snippet, artifactType: 'AIPrompt' }],
    ['empty title and code', { ...snippet, title: '', blocks: [{ ...block, code: '', vars: [] }] }],
];

const click = (selector: string) => (dom: WebviewDom): void => dom.fire(dom.el(selector), 'click');
const typeCode = (dom: WebviewDom): void => {
    dom.el('.code-content')!.textContent = 'edited';
    dom.fire(dom.el('#codeWrapper'), 'input');
};
const msg = (command: string, payload: Record<string, unknown> = {}, ...before: Incoming['before'] & object): Incoming =>
    ({ message: { command, ...payload }, before });

/** Builds every page. Uses `require`, so that a Spanish run gets the Spanish texts. */
function screens(): Record<string, RecordedPage[]> {
    const main = require('../src/ui/views/mainView.render.js') as typeof import('../src/ui/views/mainView.render.js');
    const preview = require('../src/ui/views/mainView.preview.js') as typeof import('../src/ui/views/mainView.preview.js');
    const form = require('../src/ui/panels/artifactForm/form.html.js') as typeof import('../src/ui/panels/artifactForm/form.html.js');
    const blocks = require('../src/ui/panels/artifactForm/form.blocks.js') as typeof import('../src/ui/panels/artifactForm/form.blocks.js');
    const client = require('../src/ui/panels/artifactForm/form.clientJs.js') as typeof import('../src/ui/panels/artifactForm/form.clientJs.js');
    const sets = require('../src/ui/panels/varsetForm/varsetForm.render.js') as typeof import('../src/ui/panels/varsetForm/varsetForm.render.js');
    const { VarSetDiffView } = require('../src/preview/var-set-diff-view.js') as typeof import('../src/preview/var-set-diff-view.js');
    const settings = require('../src/ui/panels/settings.panel.js') as typeof import('../src/ui/panels/settings.panel.js');

    const idle = main.renderIdleHtml(main.buildCreateItems(), [], 'csp', 'n', main.buildBrowseItems());
    const single = preview.renderMainViewPreviewHtml(
        { kind: 'single', artifact, varSources: { 'VK-host': 'Dev' } }, [], 'csp', 'n');
    const change: ApplyChange = { name: 'VK-host', before: 'localhost', after: 'b', action: 'overridden' };
    const showDiff = { command: 'showVarSetDiff', html: new VarSetDiffView(new Html()).html({ changes: [change], subSetName: 'Dev' }) };
    const diffShown = (dom: WebviewDom): void => dom.dispatch(showDiff);
    const badge = { values: { 'VK-host': 'b' }, subSetName: 'Prod', varNames: ['VK-host'] };

    const previewIncoming: Incoming[] = [
        msg('updateVars', { vars: [{ name: 'VK-host', defaultValue: 'z' }, { name: 'VK-new', defaultValue: 'n' }] }),
        msg('updateVars', { vars: [] }),
        msg('fileUpdated', { artifact: { code: 'new VK-port', vars: [{ name: 'VK-port', defaultValue: '22' }] } }),
        msg('fileUpdated', { artifact: { code: 'new', vars: [] } }, typeCode),
        msg('showVarSetDiff', { html: showDiff.html }),
        msg('varSetApplied', badge, diffShown),
        msg('varSetCancelled', {}, diffShown),
        msg('codeStaged', { code: 'from the editor' }),
        msg('overwriteDone', {}, typeCode),
        msg('setInsertAvailable', { value: false }),
        msg('setInsertAvailable', { value: true }, dom => dom.dispatch({ command: 'setInsertAvailable', value: false })),
        msg('setVarsHeight', { value: '40vh' }),
        msg('measurePane'),
    ];

    const formIncoming = (model: ArtifactFormModel): Incoming[] => [
        msg('nameValidation', { ok: false, reason: 'Taken' }),
        msg('nameValidation', { ok: false }),
        msg('nameValidation', { ok: true }, dom => dom.dispatch({ command: 'nameValidation', ok: false })),
        msg('varsDetected', { blockIndex: 0, vars: [{ name: 'VK-host' }, { name: 'VK-port' }] }),
        msg('varsDetected', { blockIndex: 0, vars: [] }),
        msg('saveResult', { ok: false, error: 'No' }, click('#save-btn')),
        msg('saveResult', { ok: true }, click('#save-btn')),
        msg('removeBlockConfirmed', { confirmed: true, blockIndex: model.blocks.length - 1 }),
        msg('removeBlockConfirmed', { confirmed: false, blockIndex: 0 }),
        msg('deleteEntireConfirmed', { confirmed: true }),
        msg('deleteEntireConfirmed', { confirmed: false }),
        msg('cancelConfirmed', { confirmed: true }),
        msg('cancelConfirmed', { confirmed: false }),
        msg('blockUpdated', { index: 0, code: 'echo VK-new', language: 'python' }),
        msg('clearBlockConfirmed', { confirmed: true, index: 0 }),
        msg('clearBlockConfirmed', { confirmed: false, index: 0 }),
    ];

    const saveFailed = [msg('saveFailed', { reason: 'Name taken' }, click('#vsfSave'))];
    const varSet = (name: string, payload: Parameters<typeof sets.renderVarSetFormHtml>[0], mode: 'create' | 'edit'): RecordedPage =>
        ({ name, html: sets.renderVarSetFormHtml(payload, [], 'csp', 'n', mode), incoming: saveFailed });
    const head = { title: 'Env <a & b>', description: '', tags: ['api'] };
    const sub = { heading: 'Dev', description: '', pairs: [['VK-host', 'a'], ['VK-port', '1']] as [string, string][] };

    const webview: vscode.Webview = {
        options: {}, html: '', cspSource: 'csp', asWebviewUri: uri => uri,
        onDidReceiveMessage: new vscode.EventEmitter<unknown>().event, postMessage: () => Promise.resolve(true),
    };
    const dirs = [
        { dir: 'Snippets', name: 'Snippets', default: true, exists: true },
        { dir: 'Templates', name: 'Templates', default: false, exists: false },
    ];

    return {
        'main-pane': [
            { name: 'first open', html: idle },
            { name: 'restored', html: idle, state: { mode: 'open', query: 'te' } },
        ],
        'preview': [
            { name: 'single block', html: single, incoming: previewIncoming },
            { name: 'multi block', html: preview.renderMainViewPreviewHtml({ kind: 'multi', artifact }, [], 'csp', 'n') },
            { name: 'empty', html: preview.renderMainViewPreviewHtml({ kind: 'empty' }, [], 'csp', 'n') },
        ],
        'artifact-form': forms.map(([name, model]) => ({
            name,
            html: form.buildFormHtml({ model, cspSource: 'csp', cssUri: [], nonce: 'n', codeBlockHtml: blocks.formCodeBlockHtml, clientJs: client.FORM_CLIENT_JS }),
            incoming: formIncoming(model),
        })),
        'varset-form': [
            varSet('create', { ...head, pairs: sub.pairs }, 'create'),
            varSet('edit, one untitled sub-set', { ...head, subSets: [{ ...sub, heading: '' }] }, 'edit'),
            varSet('edit, two sub-sets', { ...head, subSets: [sub, { ...sub, heading: 'Prod' }] }, 'edit'),
        ],
        'settings': [{
            name: 'settings',
            html: settings.getWebviewContent(webview, vscode.Uri.file('/x')),
            incoming: [
                msg('updateMainPane', { widthSteps: 0, varsFraction: 0.4 }),
                msg('updateMainPane', { widthSteps: 3, varsFraction: 0.25 }),
                msg('updatePath', { path: '/vault <a & b>', dirs }),
                msg('updatePath', { path: '/vault' }),
                msg('updateDirs', { dirs }),
            ],
        }],
    };
}

const readRepoJson = (file: string): unknown => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8'));

suite('golden: interactions', function () {
    this.timeout(60000);
    const golden = new Golden('interactions');
    const languages = [
        ['', (): Record<string, RecordedPage[]> => screens()],
        ['.es', (): Record<string, RecordedPage[]> => new SpanishTexts().during(screens)],
    ] as const;

    for (const [suffix, load] of languages) {
        for (const name of ['main-pane', 'preview', 'artifact-form', 'varset-form', 'settings']) {
            test(`${name}${suffix}: controls and messages`, () => {
                const pages = load()[name];
                const recorded = pages.map(page => {
                    const recorder = new InteractionRecorder(page);
                    const sent = [...new Set((page.incoming ?? []).map(i => String(i.message['command'])))].sort();
                    assert.deepStrictEqual(sent, recorder.handledCommands(), `${name}/${page.name}: every handled command needs an entry`);
                    return recorder.record();
                });
                golden.assert(`${name}${suffix}.txt`, recorded.join('\n'));
            });
        }
    }

    const nls: ReadonlyArray<readonly [string, Readonly<Record<string, string>>]> = [['', {}], ['.es', readRepoJson('package.nls.es.json') as Record<string, string>]];
    for (const [suffix, translated] of nls) {
        test(`manifest${suffix}: commands, menus, when clauses, key bindings, views and settings`, () => {
            const manifest = readRepoJson('package.json') as { activationEvents: unknown; contributes: Record<string, unknown> };
            const offered = { activationEvents: manifest.activationEvents, keybindings: [], ...manifest.contributes };
            // As VS Code does it: a key without a translation shows its English text.
            const shown = (_key: string, value: unknown): unknown =>
                typeof value === 'string' ? translated[value.slice(1, -1)] ?? resolveNls(value) : value;
            golden.assert(`manifest${suffix}.json`, `${JSON.stringify(offered, shown, 2)}\n`);
        });
    }
});
