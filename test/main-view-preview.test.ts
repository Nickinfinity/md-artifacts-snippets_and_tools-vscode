import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { Html, WebviewChannel } from 'md-artifacts-client-lib-ts/vscode';
import { MainPanePages } from './main-pane-pages.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { ARTIFACTS } from '../src/types/constants.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import type { PreviewState } from '../src/preview/preview-pane.js';
import { IdleView } from '../src/views/idle-view.js';
import { MainPane } from '../src/views/main-pane.js';
import { MultiBlockPreviewView } from '../src/preview/multi-block-preview-view.js';
import { CodeHighlighter } from '../src/shared/code-highlighter.js';

/**
 * Unit tests for how the main pane comes on screen (`MainPane.reveal`) and which
 * page it picks (`MainPaneView`).
 *
 * `resolveWebviewView` fires lazily, on first reveal, so `reveal` must wait for
 * it. The page of a preview must be the one of the existing views, byte for byte:
 * no second renderer.
 */

const html = new Html();
const kinds = new KindPresenter(ARTIFACTS);
const idleView = new IdleView(html, kinds);
const pages = new MainPanePages();
const paneView = pages.all;

/** What the pane hands a view. */
const PAGE = { nonce: 'test-nonce', cspSource: "'self'", styles: html.styleLinks(['base.css']) };

/** Minimal single-block fixture, matching the shape `preview-copy.test.ts` uses. */
function fixture(overrides: Partial<ParsedArtifactFile['frontmatter']> = {}): ParsedArtifactFile {
    return {
        filePath:     '/vault/Snippets/demo.md',
        fileName:     'demo',
        relativePath: 'demo.md',
        frontmatter:  { artifactType: 'Snippet', title: 'Demo', ...overrides },
        code:         'console.log(<VK-msg>);',
        vars:         [{ name: 'VK-msg', defaultValue: 'hi' }],
        blocks:       [],
    };
}

/** What `reveal` reads of a `WebviewView`. */
class RevealedView {
    visible = true;
    readonly shows: boolean[] = [];
    private readonly disposed: Array<() => void> = [];
    readonly webview = {
        options: {}, html: '', cspSource: "'self'",
        asWebviewUri: (uri: vscode.Uri) => uri,
        postMessage: async () => true,
        onDidReceiveMessage: () => new vscode.Disposable(() => { /* no traffic */ }),
    };
    show(preserveFocus?: boolean): void { this.shows.push(preserveFocus === true); }
    onDidChangeVisibility(): vscode.Disposable { return new vscode.Disposable(() => { /* never changes */ }); }
    onDidDispose(listener: () => void): vscode.Disposable {
        this.disposed.push(listener);
        return new vscode.Disposable(() => { /* kept for the test's lifetime */ });
    }
    close(): void { for (const listener of this.disposed) { listener(); } }
    asView(): vscode.WebviewView { return this as unknown as vscode.WebviewView; }
}

/** A pane whose focus command does what `onRun` says. */
function revealPane(onRun: (pane: MainPane) => Promise<void> = async () => { /* nothing comes */ }) {
    const ran: string[] = [];
    const pane: MainPane = new MainPane(
        new WebviewChannel(new Set()), paneView, html, vscode.Uri.file('/ext'), kinds,
        { run: async id => { ran.push(id); await onRun(pane); } },
        { report: () => { /* no engine here */ } },
        { write: () => { /* not read */ } },
    );
    return { pane, ran };
}

/** Whether the promise is still open after a while. */
async function stillWaiting(pending: Promise<unknown>): Promise<boolean> {
    const open = Symbol('open');
    return await Promise.race([pending, new Promise(resolve => setTimeout(resolve, 50, open))]) === open;
}

suite('mainView.preview — ensureView (H3)', () => {

    test('short-circuits when already resolved — focus() is never called', async () => {
        const { pane, ran } = revealPane();
        const view = new RevealedView();
        pane.resolveWebviewView(view.asView());
        await pane.reveal();
        assert.deepStrictEqual(ran, []);
        assert.deepStrictEqual(view.shows, []);
    });

    test('a view disposed after the next one came takes nothing away', async () => {
        const { pane, ran } = revealPane();
        const old = new RevealedView();
        pane.resolveWebviewView(old.asView());
        pane.resolveWebviewView(new RevealedView().asView());
        old.close();
        assert.strictEqual(pane.visible(), true);
        assert.strictEqual(await stillWaiting(pane.reveal()), false);
        assert.deepStrictEqual(ran, []);
    });

    test('resolved but hidden (retainContextWhenHidden) — focus() reveals once', async () => {
        const { pane, ran } = revealPane();
        const view = new RevealedView();
        pane.resolveWebviewView(view.asView());
        view.visible = false;
        await pane.reveal();
        assert.deepStrictEqual(view.shows, [true]);
        assert.deepStrictEqual(ran, []);
    });

    test('awaits focus() to completion before resolving — a slow reveal is not raced past', async () => {
        const order: string[] = [];
        const { pane, ran } = revealPane(async p => {
            setTimeout(() => { order.push('view-resolved'); p.resolveWebviewView(new RevealedView().asView()); }, 10);
        });
        await pane.reveal();
        order.push('revealed');
        assert.deepStrictEqual(order, ['view-resolved', 'revealed']);
        assert.deepStrictEqual(ran, ['md-artifacts.mainView.focus']);
    });

    test('propagates a rejected focus() rather than swallowing it', async () => {
        const { pane } = revealPane(async () => { throw new Error('reveal failed'); });
        await assert.rejects(() => pane.reveal(), /reveal failed/);
    });

    test('throws when focus() resolves without the view actually resolving (broken focus() contract)', async () => {
        // The view came and went again before reveal could use it.
        const { pane } = revealPane(async p => {
            const view = new RevealedView();
            p.resolveWebviewView(view.asView());
            view.close();
        });
        await assert.rejects(() => pane.reveal(), /did not resolve/);
    });

    test('a view that never comes is waited for, without a time limit', async () => {
        const { pane } = revealPane();
        assert.strictEqual(await stillWaiting(pane.reveal()), true);
    });
});

suite('mainView.preview — renderMainViewPreviewHtml (dispatch only, no second renderer)', () => {

    test('empty state renders the shared empty-state placeholder', () => {
        const html = paneView.render({ kind: 'empty' }, PAGE);
        assert.ok(html.includes('Select a file to preview'));
    });

    test('single-block state is byte-identical to calling PreviewView directly', () => {
        const artifact = fixture();
        const state: PreviewState = { kind: 'single', artifact };
        const viaDispatch = paneView.render(state, PAGE);

        const viaDirect = pages.single.render({ artifact }, PAGE);

        assert.strictEqual(viaDispatch, viaDirect);
    });

    test('multi-block state is byte-identical to calling MultiBlockPreviewView directly', () => {
        const artifact: ParsedArtifactFile = {
            ...fixture(),
            blocks: [
                { heading: 'Dev', description: '', code: 'a', fenceLang: 'bash', vars: [] },
                { heading: 'Prod', description: '', code: 'b', fenceLang: 'bash', vars: [] },
            ],
        };
        const viaDispatch = paneView.render({ kind: 'multi', artifact }, PAGE);

        const viaDirect = new MultiBlockPreviewView(html, new CodeHighlighter(html)).render({ artifact }, PAGE);

        assert.strictEqual(viaDispatch, viaDirect);
    });

    test('single-block state carries varSources through to the "from:" badge', () => {
        const artifact = fixture();
        const html = paneView.render({ kind: 'single', artifact, varSources: { 'VK-msg': 'My Set' } }, PAGE);
        assert.ok(html.includes('from: My Set'));
    });

    test('idle state is byte-identical to calling IdleView directly', () => {
        assert.strictEqual(paneView.render({ kind: 'idle' }, PAGE), idleView.render(undefined, PAGE));
    });
});
