import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { setSessionVault } from '../src/app/bridge.js';
import type { PreviewController } from '../src/preview/preview-controller.js';
import { openArtifactPicker } from '../src/ui/panels/artifactPicker.panel.js';
import { FakeEngine } from './fake-engine.js';
import { recordedRead } from './recorded.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import { treeToItems } from '../src/ui/panels/artifactPicker/navigator.helpers.js';

suite('navigator — engine tree mapping', () => {
    test('back row, dirs, then files; uri built inside the vault', () => {
        const items = treeToItems({ dirs: ['sub'], files: [{ path: 'Snippets/a.md', name: 'a', title: 'A' }] }, '', true, '/v');
        assert.deepStrictEqual(items.map(i => i.label), ['$(arrow-left)  ..', '$(folder)  sub', '$(file)  A']);
        assert.strictEqual(items[2].uri?.fsPath, '/v/Snippets/a.md');
        assert.strictEqual(items[2].relPath, 'Snippets/a.md');
    });

    test('a file listed with an error is shown with a warning icon, not hidden', () => {
        const items = treeToItems({ dirs: [], files: [{ path: 'Snippets/b.md', name: 'b', error: { code: 'io.failed' } }] }, 'Snippets', false, '/v');
        assert.strictEqual(items.length, 1);
        assert.ok(items[0].label.startsWith('$(warning)'), items[0].label);
    });

    test('hostile engine path throws instead of yielding an item', () => {
        assert.throws(() => treeToItems({ dirs: [], files: [{ path: '../x.md', name: 'x' }] }, '', false, '/v'));
        assert.throws(() => treeToItems({ dirs: ['..'], files: [] }, 'Snippets', false, '/v'));
    });

    test('a cached file keeps its vars detail row', () => {
        const parsed = { frontmatter: {}, vars: [{ name: 'VK-greeting', defaultValue: 'hi' }], blocks: [], fileName: 'a' } as unknown as ParsedArtifactFile;
        const [item] = treeToItems({ dirs: [], files: [{ path: 'Snippets/a.md', name: 'a' }] }, 'Snippets', false, '/v', rel => (rel === 'Snippets/a.md' ? parsed : undefined));
        assert.ok(item.detail?.includes('greeting=hi'), String(item.detail));
    });
});

/** A `QuickPick` that the test drives, and the vault and preview behind the list. */
class ListRun {
    readonly shown: string[] = [];
    /** Answers the held read of the hovered note. */
    answer: () => void = () => undefined;
    private readonly hide: (() => void)[] = [];
    private readonly handle: vscode.Disposable;
    private readonly real = vscode.window.createQuickPick;

    constructor() {
        const list = {
            items: [] as unknown[], show: () => undefined, dispose: () => undefined,
            get activeItems() { return list.items.slice(0, 1); },
            onDidChangeActive: () => undefined, onDidAccept: () => undefined,
            onDidHide: (listener: () => void) => { this.hide.push(listener); },
        };
        (vscode.window as unknown as Record<string, unknown>)['createQuickPick'] = () => list;
        const held = new Promise<void>(resolve => { this.answer = resolve; });
        const see = async (note: ParsedArtifactFile): Promise<void> => { this.shown.push(note.fileName); };
        this.handle = new FakeEngine()
            .on('types.list', () => ({ result: [{ type: 'Snippet', dir: 'Snippets', dirExists: true }] }))
            .on('artifact.tree', () => ({ result: { dirs: [], files: [{ path: 'Snippets/a.md', name: 'a', title: 'A' }] } }))
            .on('artifact.read', async () => { await held; return { result: recordedRead('buttons-1') }; })
            .connect({
                createPreview: () => ({ showPreview: see, showMultiBlockPreview: see, showEmpty: () => undefined, end: async () => undefined }) as unknown as PreviewController,
            });
        setSessionVault('/v');
    }

    /** Opens the list and waits until the first row is hovered. */
    async open(): Promise<void> {
        await openArtifactPicker('Snippets', 'Snippets', vscode.Uri.file('/ext'), undefined, 'editor');
        await ListRun.pause();
    }

    close(): void { this.hide.forEach(listener => listener()); }

    dispose(): void {
        (vscode.window as unknown as Record<string, unknown>)['createQuickPick'] = this.real;
        setSessionVault(undefined);
        this.handle.dispose();
    }

    /** Longer than the 60 ms after which the list hovers its first row. */
    static pause(): Promise<void> { return new Promise(resolve => setTimeout(resolve, 120)); }
}

suite('navigator — a hover against a closed list', () => {
    let run: ListRun;
    setup(() => { run = new ListRun(); });
    teardown(() => run.dispose());

    test('the hovered note is shown once it is read', async () => {
        await run.open();
        run.answer();
        await ListRun.pause();
        assert.strictEqual(run.shown.length, 1);
    });

    test('the list closes while the note is read: no preview is shown', async () => {
        await run.open();
        run.close();
        run.answer();
        await ListRun.pause();
        assert.deepStrictEqual(run.shown, []);
    });
});
