import * as assert from 'assert';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { EngineRequestError, type Feature, type MdaClient, type MdaClientFactory, type MdaClientSettings } from 'md-artifacts-client-lib-ts/core';
import { SnippetsApp } from '../src/app/snippets-app.js';
import { createPreview, getEngine, getSessionVault, requestOrNotify } from '../src/app/bridge.js';
import { getAllTypes } from '../src/app/bridge.services.js';
import { CopyToClipboard } from '../src/delivery/copy-to-clipboard.js';
import { InsertAtCursor } from '../src/delivery/insert-at-cursor.js';
import { SendToTerminal } from '../src/delivery/send-to-terminal.js';
import type { PreviewControllerParts } from '../src/preview/preview-controller.js';
import type { PreviewDeliveryParts } from '../src/preview/preview-delivery.js';

const ROOT = path.resolve(__dirname, '../..');
const INSTALL = 'cargo install --git https://github.com/Nickinfinity/md-artifacts-cli --tag v0.14.0 mda';

// The `vscode` object the package sees: another one when its folder is a link out of this extension.
const PACKAGE_WINDOW = (createRequire(require.resolve('md-artifacts-client-lib-ts/vscode'))('vscode') as typeof vscode)
    .window as unknown as Record<string, unknown>;

/**
 * The app over a client that answers `vault.current()` alone, or nothing, with everything VS Code would keep recorded.
 *
 * Pattern: Template Method (test harness)
 *
 * @example
 * const run = new Harness('client.unavailable'); await run.app.activate(); run.close();
 */
class Harness {
    readonly commands: string[] = [];
    readonly executed: string[] = [];
    readonly toasts: string[] = [];
    readonly disposed: string[] = [];
    readonly views: string[] = [];
    viewOptions: unknown;
    readonly requests: string[] = [];
    settings: MdaClientSettings | undefined;
    restarts = 0;
    atStart: { commands: number; views: number } | undefined;
    pick: string | undefined;
    readonly app: SnippetsApp;
    private readonly context: vscode.ExtensionContext;
    private readonly real = {
        register: vscode.commands.registerCommand,
        execute: vscode.commands.executeCommand,
        error: PACKAGE_WINDOW['showErrorMessage'],
    };

    constructor(code: 'client.unavailable' | 'client.not_found', vault?: string) {
        const storage = vscode.Uri.file(fs.mkdtempSync(path.join(os.tmpdir(), 'mda-app-')));
        this.context = { subscriptions: [], extensionUri: vscode.Uri.file(ROOT), storageUri: storage, globalStorageUri: storage } as unknown as vscode.ExtensionContext;
        const commands = vscode.commands as unknown as Record<string, unknown>;
        commands['registerCommand'] = (id: string) => { this.commands.push(id); return this.keeps(id); };
        commands['executeCommand'] = async (id: string) => { this.executed.push(id); };
        PACKAGE_WINDOW['showErrorMessage'] =
            async (message: string) => { this.toasts.push(message); return this.pick; };

        const client = {
            vault: {
                current: async () => {
                    this.atStart = { commands: this.commands.length, views: this.views.length };
                    if (vault !== undefined) { return vault; }
                    throw EngineRequestError.client(code);
                },
            },
            use: (feature: Feature<unknown>) => feature.create({
                request: async (method: string) => { this.requests.push(method); throw EngineRequestError.client(code); },
            }),
            restart: () => { this.restarts++; },
            dispose: () => { this.disposed.push('client'); },
        } as unknown as MdaClient;
        const factory: Pick<MdaClientFactory, 'create'> = { create: () => client };
        const window = {
            registerWebviewViewProvider: (id: string, _pane: unknown, options: unknown) => { this.views.push(id); this.viewOptions = options; return this.keeps(id); },
            createTreeView: (id: string) => { this.views.push(id); return this.keeps(id) as unknown as vscode.TreeView<never>; },
        } as unknown as Pick<typeof vscode.window, 'registerWebviewViewProvider' | 'createTreeView'>;
        const seen = (s: MdaClientSettings): void => { this.settings = s; };
        this.app = new (class extends SnippetsApp {
            protected override clientFactory(settings: MdaClientSettings): Pick<MdaClientFactory, 'create'> {
                seen(settings);
                return factory;
            }
        })(this.context, window);
    }

    close(): void {
        this.app.dispose();
        this.context.subscriptions.forEach(s => s.dispose());
        const commands = vscode.commands as unknown as Record<string, unknown>;
        commands['registerCommand'] = this.real.register;
        commands['executeCommand'] = this.real.execute;
        PACKAGE_WINDOW['showErrorMessage'] = this.real.error;
    }

    private keeps(name: string): vscode.Disposable {
        return new vscode.Disposable(() => { this.disposed.push(name); });
    }
}

suite('app start', () => {
    test('a start without an engine resolves, registers every command and disposes nothing', async () => {
        const run = new Harness('client.unavailable');
        try {
            await run.app.activate();
            const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { contributes: { commands: { command: string }[] } };
            assert.deepStrictEqual(manifest.contributes.commands.map(c => c.command).filter(id => !run.commands.includes(id)), []);
            assert.deepStrictEqual(run.atStart, { commands: run.commands.length, views: 2 }, 'commands and views come before the vault');
            assert.deepStrictEqual(run.views, ['md-artifacts.mainView', 'md-artifacts.variablesView']);
            assert.deepStrictEqual(run.viewOptions, { webviewOptions: { retainContextWhenHidden: true } }, 'a hidden pane keeps what the user typed');
            assert.strictEqual(run.disposed.length, 0);
            assert.deepStrictEqual(run.settings?.requiredKinds, getAllTypes());
            assert.ok(run.executed.includes('md-artifacts.settings'), 'no vault opens Settings');
        } finally { run.close(); }
        assert.ok(run.disposed.includes('client'));
        assert.throws(() => getEngine(), /client\.unavailable/);
    });

    test('🔒 each delivery action is wired under its own name', async () => {
        const run = new Harness('client.unavailable');
        try {
            await run.app.activate();
            const preview = createPreview({ editor: undefined, surface: 'editor', onSaved: () => undefined, closePicker: () => undefined });
            const { insert, terminal, copy } = (preview['parts'].delivery as unknown as { parts: PreviewDeliveryParts }).parts;
            assert.ok(insert instanceof InsertAtCursor);
            assert.ok(terminal instanceof SendToTerminal);
            assert.ok(copy instanceof CopyToClipboard);
        } finally { run.close(); }
    });

    test('the parts of one preview share its note and its gate, two previews share neither', async () => {
        const run = new Harness('client.unavailable');
        try {
            await run.app.activate();
            const build = (): { own: PreviewControllerParts; delivery: PreviewDeliveryParts } => {
                const own = createPreview({ editor: undefined, surface: 'editor', onSaved: () => undefined, closePicker: () => undefined })['parts'];
                return { own, delivery: (own.delivery as unknown as { parts: PreviewDeliveryParts }).parts };
            };
            const first = build();
            const second = build();
            assert.strictEqual(first.delivery.shown, first.own.shown);
            assert.strictEqual(first.delivery.batch, first.own.batch, 'an index step would never end');
            assert.notStrictEqual(first.own.shown, second.own.shown);
            assert.notStrictEqual(first.own.batch, second.own.batch);
            assert.strictEqual(first.own.pane, second.own.pane);
        } finally { run.close(); }
    });

    test('a start with a vault selects it, lists its variables and leaves Settings closed', async () => {
        const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'mda-vault-'));
        const run = new Harness('client.unavailable', vault);
        try {
            await run.app.activate();
            assert.strictEqual(getSessionVault(), vault);
            assert.ok(run.requests.includes('vars.list'), run.requests.join());
            assert.ok(!run.executed.includes('md-artifacts.settings'));
        } finally { run.close(); }
    });

    test('a missing engine shows the install line that pins v0.14.0', async () => {
        const run = new Harness('client.not_found');
        try {
            await run.app.activate();
            assert.ok(run.toasts.some(t => t.endsWith(INSTALL)), run.toasts.join('|'));
        } finally { run.close(); }
    });

    test('Restart restarts the client, and reloads the window once the engine settings changed', async () => {
        const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('mdArtifacts');
        const settle = (): Promise<void> => new Promise(r => setTimeout(r, 20));
        const run = new Harness('client.unavailable');
        try {
            await config().update('engine.debug', 'trace', vscode.ConfigurationTarget.Global);
            run.pick = 'Restart engine';
            await run.app.activate();
            await settle();
            assert.ok(run.toasts.includes('Engine trace output may contain secrets (file contents, variable values).'));
            assert.strictEqual(run.restarts, 1);
            assert.ok(!run.executed.includes('workbench.action.reloadWindow'));

            await config().update('engine.debug', 'off', vscode.ConfigurationTarget.Global);
            await requestOrNotify('config.get', {});
            await settle();
            assert.ok(run.executed.includes('workbench.action.reloadWindow'));
            assert.strictEqual(run.restarts, 1);
        } finally {
            await config().update('engine.debug', undefined, vscode.ConfigurationTarget.Global);
            run.close();
        }
    });
});
