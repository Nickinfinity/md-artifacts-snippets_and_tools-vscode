import { Html } from 'md-artifacts-client-lib-ts/vscode';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ResolvedTarget } from '../src/commands/variables.command.helpers.js';
import type { ApplyChange } from '../src/types/varset.types.js';
import type { VariableNode } from '../src/ui/views/variablesView.provider.js';
import { Golden } from './golden.js';
import { SpanishTexts } from './spanish-texts.js';

/** Goldens of the settings page, the three View Info popups and the apply diff. */

const EXTENSION_ROOT = path.resolve(__dirname, '../..');

const VARS = [{ name: 'VK-host', defaultValue: 'localhost' }, { name: 'VK-port', defaultValue: '' }];
const BLOCKS = [
    { heading: 'Local Dev', description: 'Runs on `localhost`.', language: '', code: '', vars: VARS },
    { heading: '', description: '', language: '', code: '', vars: [] },
];

/** One named set with two sub-sets, the second without heading and variables. */
const TARGET: ResolvedTarget = {
    vaultRoot: vscode.Uri.file('/vault'),
    filePath: '/vault/Variables/web/servers.md',
    parsed: {
        filePath: '/vault/Variables/web/servers.md', fileName: 'servers', relativePath: 'web/servers.md',
        frontmatter: { artifactType: 'Variables' }, code: '', vars: [],
        blocks: BLOCKS.map(b => ({ heading: b.heading, description: b.description, code: '', vars: b.vars })),
    },
    model: {
        artifactType: 'Variables', title: 'Servers <dev> & "test"', description: 'Where the app runs.',
        tags: ['web', 'dev'], env: 'dev', blocks: BLOCKS,
    },
    subIdx: 0,
    varIdx: 0,
    subSets: [],
    relPath: 'Variables/web/servers.md',
    hash: 'hash',
};

const CHANGES: ApplyChange[] = [
    { name: 'VK-host', before: '', after: 'localhost', action: 'filled' },
    { name: 'VK-port', before: '80', after: '<8080>', action: 'overridden' },
    { name: 'VK-user', before: 'admin', after: '', action: 'kept' },
];

/** The settings page of a real, short-lived panel: only a real webview gives its URIs. */
function settingsPage(): string {
    const { getWebviewContent } = require('../src/ui/panels/settings.panel.js') as typeof import('../src/ui/panels/settings.panel.js');
    const panel = vscode.window.createWebviewPanel('golden', 'golden', vscode.ViewColumn.One);
    try {
        return getWebviewContent(panel.webview, vscode.Uri.file(EXTENSION_ROOT));
    } finally {
        panel.dispose();
    }
}

/** The View Info page of one kind of Variables-pane row. */
function infoPage(kind: VariableNode['kind']): string {
    const { buildVariablesInfo } = require('../src/commands/variables-info.command.js') as typeof import('../src/commands/variables-info.command.js');
    const { renderInfoHtml } = require('../src/ui/panels/infoPanel/infoPanel.render.js') as typeof import('../src/ui/panels/infoPanel/infoPanel.render.js');
    return renderInfoHtml(buildVariablesInfo(TARGET, kind), ['WEBVIEW-ROOT/src/ui/base.css'], 'CSP-SOURCE', 'NONCE');
}

/** The apply confirmation with one row per action. */
function diffPage(): string {
    const { VarSetDiffView } = require('../src/preview/var-set-diff-view.js') as typeof import('../src/preview/var-set-diff-view.js');
    return new VarSetDiffView(new Html()).html({ changes: CHANGES, subSetName: 'Local Dev' });
}

const SCREENS: ReadonlyArray<readonly [string, () => string]> = [
    ['settings', settingsPage],
    ['info-file', () => infoPage('file')],
    ['info-subset', () => infoPage('subset')],
    ['info-var', () => infoPage('var')],
    ['apply-diff', diffPage],
];

suite('Golden panels', () => {
    const golden = new Golden('panels');

    for (const [name, page] of SCREENS) {
        test(`${name} in English`, () => golden.assert(`${name}.html`, page()));
        test(`${name} in Spanish`, () => golden.assert(`${name}.es.html`, new SpanishTexts().during(page)));
    }
});
