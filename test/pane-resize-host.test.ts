import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { createPreviewWidth } from '../src/app/bridge.services.js';
import type { PaneMetrics } from '../src/shared/pane-width-controller.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import { getMainViewProvider, type MainViewProvider } from '../src/ui/views/mainView.provider.js';

/**
 * The resize against the real workbench. The commands are internals of VS Code: 1.151 changed what
 * they move, every one still resolved, and the tests over a fake runner stayed green.
 *
 * Pattern: Test Fixture
 *
 * @example
 * const pane = await HostPane.open();
 */
class HostPane {
    private onMetrics: ((m: PaneMetrics) => void) | undefined;
    readonly width = createPreviewWidth(msg => { void this.main.resolvedView()?.webview.postMessage(msg); });

    private constructor(private readonly main: MainViewProvider) {
        main.onWebviewMessage(msg => {
            if (msg.command !== 'paneMetrics') { return; }
            this.onMetrics?.(msg as unknown as PaneMetrics);
            this.width.resolveMeasure(msg);
        });
    }

    /** @returns The pane of the activated extension, on a preview page. @example await HostPane.open(); */
    static async open(): Promise<HostPane> {
        await vscode.extensions.all.find(e => e.packageJSON?.name === 'md-artifacts-snippets-and-tools-vscode')?.activate();
        const main = getMainViewProvider();
        assert.ok(main, 'the extension registered no main pane');
        await main.focus();
        await vscode.commands.executeCommand('md-artifacts.variablesView.focus');
        const artifact = {
            filePath: '/v/Snippets/demo.md', fileName: 'demo', relativePath: 'demo.md',
            frontmatter: { artifactType: 'Snippet', title: 'Demo', language: 'typescript', tags: [] },
            code: 'const a = 1;', vars: [], blocks: [],
        } as unknown as ParsedArtifactFile;
        main.showPreview({ kind: 'single', artifact, varSources: {}, insertAvailable: true } as unknown as Parameters<MainViewProvider['showPreview']>[0]);
        return new HostPane(main);
    }

    /** @returns What the page measures, asked until it answers. @example (await pane.metrics()).paneWidth; */
    async metrics(): Promise<PaneMetrics> {
        for (let i = 0; i < 40; i++) {
            const got = await new Promise<PaneMetrics | undefined>(resolve => {
                this.onMetrics = resolve;
                void this.main.resolvedView()?.webview.postMessage({ command: 'measurePane' });
                setTimeout(() => { resolve(undefined); }, 150);
            });
            if (got) { return got; }
        }
        throw new Error('the page never answered measurePane');
    }

    /** Puts the pane back. @example pane.close(); */
    close(): void { this.main.endPreview(); }
}

suite('pane resize in the real workbench', () => {

    test('the pane reaches its target and returns to its width', async function () {
        this.timeout(20_000);
        const pane = await HostPane.open();
        try {
            const before = await pane.metrics();
            const target = Math.min(before.availWidth / 3, 700);
            assert.ok(before.paneWidth < target, `nothing to widen: ${before.paneWidth} of ${target}`);

            await pane.width.widen();
            const wide = (await pane.metrics()).paneWidth;
            assert.ok(wide >= target, `the pane stayed at ${wide}px, target ${target}px: the resize commands of this VS Code move something else`);

            await pane.width.restore();
            await new Promise(resolve => setTimeout(resolve, 150));
            assert.strictEqual((await pane.metrics()).paneWidth, before.paneWidth);
        } finally {
            pane.close();
        }
    });

    test('an open picker keeps its text and stays open', async function () {
        this.timeout(20_000);
        const pane = await HostPane.open();
        const picker = vscode.window.createQuickPick();
        let hidden = false;
        picker.onDidHide(() => { hidden = true; });
        try {
            picker.ignoreFocusOut = true;
            picker.items = [{ label: 'aa' }, { label: 'ab' }];
            picker.show();
            picker.value = 'a';
            const before = (await pane.metrics()).paneWidth;
            await pane.width.widen();
            assert.ok((await pane.metrics()).paneWidth > before);
            assert.deepStrictEqual([hidden, picker.value], [false, 'a']);
            await pane.width.restore();
        } finally {
            picker.dispose();
            pane.close();
        }
    });
});
