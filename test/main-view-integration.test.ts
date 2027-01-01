import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { Html, WebviewChannel } from 'md-artifacts-client-lib-ts/vscode';
import { MainPanePages } from './main-pane-pages.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { ARTIFACTS } from '../src/types/constants.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import { IdleView } from '../src/views/idle-view.js';
import { MainPane } from '../src/views/main-pane.js';

/** A minimal single-block artifact whose code renders visible `.code-line-row`s. */
function fakeArtifact(): ParsedArtifactFile {
    return {
        filePath:     '/v/Snippets/demo.md',
        fileName:     'demo',
        relativePath: 'demo.md',
        frontmatter:  { artifactType: 'Snippet', title: 'Demo', language: 'typescript', tags: [] },
        code:         'const answer = 42;',
        vars:         [],
        blocks:       [],
    } as unknown as ParsedArtifactFile;
}

/** What the fake view adds to a `WebviewView`. */
type FakeView = vscode.WebviewView & {
    setVisible(v: boolean): void; fireDispose(): void; send(message: unknown): void; shows: boolean[]; posted: unknown[];
};

/** Minimal stand-in for the `WebviewView` VS Code hands `resolveWebviewView`. */
function fakeView(): FakeView {
    const disposeListeners: Array<() => void> = [];
    const visibilityListeners: Array<() => void> = [];
    const messageListeners = new Set<(m: unknown) => void>();
    let visible = true;
    const shows: boolean[] = [];
    const posted: unknown[] = [];
    const view = {
        webview: {
            options: {},
            html: '',
            cspSource: 'vscode-webview:',
            asWebviewUri: (u: vscode.Uri) => u,
            postMessage: async (m: unknown) => { posted.push(m); return true; },
            onDidReceiveMessage: (l: (m: unknown) => void) => {
                messageListeners.add(l);
                return new vscode.Disposable(() => { messageListeners.delete(l); });
            },
        },
        get visible() { return visible; },
        onDidChangeVisibility: (l: () => void) => { visibilityListeners.push(l); return new vscode.Disposable(() => { /* kept for the test's lifetime */ }); },
        onDidDispose: (l: () => void) => { disposeListeners.push(l); return new vscode.Disposable(() => { /* kept for the test's lifetime */ }); },
        shows,
        posted,
        show: (preserveFocus?: boolean) => { shows.push(preserveFocus === true); },
        setVisible(v: boolean) { visible = v; for (const l of visibilityListeners) { l(); } },
        fireDispose() { for (const l of disposeListeners) { l(); } },
        send(message: unknown) { for (const l of messageListeners) { l(message); } },
    };
    return view as unknown as FakeView;
}

/** A pane whose commands are only recorded. */
function fakePane(): { pane: MainPane; ran: string[] } {
    const html = new Html();
    const kinds = new KindPresenter(ARTIFACTS);
    const ran: string[] = [];
    const pane = new MainPane(
        new WebviewChannel(new Set()),
        new MainPanePages().all,
        html, vscode.Uri.file('/ext'), kinds,
        { run: async id => { ran.push(id); } },
        { report: () => { /* no engine here */ } },
        { write: () => { /* not read */ } },
    );
    return { pane, ran };
}

/** A router that keeps what it is given. */
function recordingRouter(): { got: unknown[]; route(raw: unknown): Promise<void> } {
    const got: unknown[] = [];
    return { got, route: async raw => { got.push(raw); } };
}

/** Identifies the idle page by a marker: every render has a new nonce. */
const isIdle = (view: FakeView): boolean => view.webview.html.includes('codicon-add');

/**
 * The joins of the main pane (ledger #116): surface, channel, views and routers
 * together, through a real `MainPane`.
 */
suite('ORCH-7 integration — main pane joins (ledger #116)', () => {

    test('resolveWebviewView on a new pane gives the idle page', () => {
        const { pane } = fakePane();
        const view = fakeView();
        pane.resolveWebviewView(view);
        assert.ok(isIdle(view));
        assert.deepStrictEqual(view.webview.options, {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(vscode.Uri.file('/ext'), 'src', 'ui')],
        });
    });

    test('a message of the page after end reaches no listener', () => {
        const { pane } = fakePane();
        const view = fakeView();
        const router = recordingRouter();
        pane.resolveWebviewView(view);
        pane.listen(router);
        view.send({ command: 'cancel' });
        pane.end();
        view.send({ command: 'insert' });
        assert.deepStrictEqual(router.got, [{ command: 'cancel' }]);
    });

    test('a listener still gets messages after the view was hidden and made anew', () => {
        const { pane } = fakePane();
        const first = fakeView();
        const router = recordingRouter();
        pane.resolveWebviewView(first);
        pane.listen(router);
        first.fireDispose();
        const next = fakeView();
        pane.resolveWebviewView(next);
        next.send({ command: 'cancel' });
        assert.deepStrictEqual(router.got, [{ command: 'cancel' }]);
    });

    test('after end, a view made anew shows the idle page', () => {
        const { pane } = fakePane();
        const first = fakeView();
        pane.resolveWebviewView(first);
        pane.show({ kind: 'single', artifact: fakeArtifact() });
        first.fireDispose();
        pane.end();
        const next = fakeView();
        pane.resolveWebviewView(next);
        assert.ok(isIdle(next));
        assert.ok(!next.webview.html.includes('code-line-row'));
    });

    test('the idle commands run in both modes and do not reach the listener', () => {
        const { pane, ran } = fakePane();
        const view = fakeView();
        const router = recordingRouter();
        pane.resolveWebviewView(view);
        pane.listen(router);
        view.send({ command: 'createType', type: 'Snippet' });
        pane.show({ kind: 'empty' });
        view.send({ command: 'browseType', type: 'Snippet' });
        view.send({ command: 'openSettings' });
        assert.deepStrictEqual(ran, ['md-artifacts.create.snippets', 'md-artifacts.insert.snippets', 'md-artifacts.settings']);
        assert.deepStrictEqual(router.got, []);
    });

    test('a createType that names no type runs no command', () => {
        const { pane, ran } = fakePane();
        const view = fakeView();
        pane.resolveWebviewView(view);
        view.send({ command: 'createType', type: 'constructor' });
        view.send({ command: 'createType', type: 7 });
        view.send({ command: 'browseType', type: 'Variables' });
        view.send(null);
        assert.deepStrictEqual(ran, []);
    });

    test('a listener that was replaced cannot stop its successor', () => {
        const { pane } = fakePane();
        const view = fakeView();
        const router = recordingRouter();
        pane.resolveWebviewView(view);
        const first = pane.listen(recordingRouter());
        const second = pane.listen(router);
        first.dispose();
        view.send({ command: 'cancel' });
        second.dispose();
        view.send({ command: 'cancel' });
        assert.strictEqual(router.got.length, 1);
    });

    // ── Gate 1: reveal() must not settle before resolveWebviewView has run ───

    test('focus() does not settle until the view has actually resolved', async () => {
        const { pane } = fakePane();
        let settled = false;
        const pending = pane.reveal().then(() => { settled = true; });

        // The focus command settles when the reveal does, not when the provider
        // callback runs; settling on it alone would post into no view.
        await new Promise(r => setTimeout(r, 50));
        assert.strictEqual(settled, false, 'reveal() settled before resolveWebviewView fired');

        pane.resolveWebviewView(fakeView());
        await pending;
        assert.strictEqual(settled, true);
    });

    test('ensureView reveals (preserveFocus) a resolved-but-hidden view, and leaves a visible one alone', async () => {
        const { pane } = fakePane();
        const view = fakeView();
        pane.resolveWebviewView(view);
        view.setVisible(false);
        assert.strictEqual(pane.visible(), false);
        await pane.reveal();
        assert.deepStrictEqual(view.shows, [true]);

        const shown = fakeView();
        const other = fakePane().pane;
        other.resolveWebviewView(shown);
        assert.strictEqual(other.visible(), true);
        await other.reveal();
        assert.deepStrictEqual(shown.shows, []);
    });

    test('a hide-dispose re-arms resolution, so the next focus() waits for the new view', async () => {
        const { pane } = fakePane();
        const view = fakeView();
        pane.resolveWebviewView(view);
        view.fireDispose();
        assert.strictEqual(pane.visible(), false);

        let settled = false;
        const pending = pane.reveal().then(() => { settled = true; });
        await new Promise(r => setTimeout(r, 50));
        assert.strictEqual(settled, false, 'reveal() reused the previous view’s settled promise');
        pane.resolveWebviewView(fakeView());
        await pending;
    });

    // ── Gate 4: preview ⇄ idle ────────────────────────────────────────────────

    test('showPreview renders preview mode; endPreview returns the pane to idle', () => {
        const { pane } = fakePane();
        const view = fakeView();
        pane.resolveWebviewView(view);
        assert.ok(isIdle(view), 'idle mode did not render the create rows');

        pane.show({ kind: 'empty' });
        assert.ok(!isIdle(view), 'preview mode still shows the create rows');

        pane.end();
        assert.ok(isIdle(view), 'end did not restore the create list');
    });

    // ── Gate 2: no cross-session leakage across an artifact swap ─────────────

    test('a message queued for artifact A never reaches artifact B', () => {
        const { pane } = fakePane();
        const view = fakeView();
        view.setVisible(false);
        pane.resolveWebviewView(view);

        // Artifact A's update arrives while the pane is hidden, so it waits.
        pane.post({ command: 'fileUpdated', artifact: 'A' });
        pane.show({ kind: 'single', artifact: fakeArtifact() });
        view.setVisible(true);

        assert.deepStrictEqual(view.posted, [], 'A stale message reached the sink after the swap');
    });

    test('clear is non-terminal — the host still works afterwards', () => {
        const { pane } = fakePane();
        const view = fakeView();
        view.setVisible(false);
        pane.resolveWebviewView(view);

        pane.post({ command: 'fileUpdated', artifact: 'A' });
        pane.clear();
        pane.post({ command: 'fileUpdated', artifact: 'B' });
        view.setVisible(true);

        assert.deepStrictEqual(view.posted, [{ command: 'fileUpdated', artifact: 'B' }],
            'clear either killed the channel or failed to drop A');
    });
});
