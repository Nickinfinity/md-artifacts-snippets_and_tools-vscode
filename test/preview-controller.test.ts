import * as assert from 'node:assert';
import type { MessageRouter, WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import { BatchGate } from '../src/preview/batch-gate.js';
import { PreviewController } from '../src/preview/preview-controller.js';
import type { PreviewPane, PreviewState } from '../src/preview/preview-pane.js';
import { PreviewTarget } from '../src/preview/preview-target.js';
import { ShownNote } from '../src/preview/shown-note.js';
import { StagedEdit } from '../src/preview/staged-edit.js';
import { VariableSources } from '../src/preview/variable-sources.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { ARTIFACTS } from '../src/types/constants.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';

/** A pane whose reveal the test holds, fails or lets through. */
class FakePane implements PreviewPane {
	mode: 'open' | 'fail' | 'hold' = 'open';
	reveals = 0;
	listens = 0;
	ends = 0;
	readonly shownStates: PreviewState[] = [];
	posted: WebviewMessage[] = [];
	private held: { open: () => void; fail: () => void }[] = [];
	private router: Pick<MessageRouter, 'route'> | undefined;

	readonly order: string[] = [];

	reveal(): Promise<void> {
		this.reveals++;
		this.order.push('reveal');
		if (this.mode === 'open') { return Promise.resolve(); }
		if (this.mode === 'fail') { return Promise.reject(new Error('no pane')); }
		return new Promise((open, fail) => { this.held.push({ open, fail: () => { fail(new Error('no pane')); } }); });
	}
	release(): void { for (const h of this.held.splice(0)) { h.open(); } }
	show(state: PreviewState): void { this.order.push('show'); this.shownStates.push(state); this.posted = []; }
	post(message: WebviewMessage): void { this.posted.push(message); }
	clear(): void { this.order.push('clear'); this.posted = []; }
	listen(router: Pick<MessageRouter, 'route'>): vscode.Disposable {
		this.listens++;
		this.router = router;
		return new vscode.Disposable(() => { if (this.router === router) { this.router = undefined; } });
	}
	end(): void { this.ends++; }
	/** What the page posts; dropped while nobody listens. */
	async send(message: WebviewMessage): Promise<void> { await this.router?.route(message); }
	commands(): string[] { return this.posted.map(m => m.command); }
}

/** A controller over the real note, sources, gate, targets and staged edit; the rest stands in. */
class Rig {
	readonly pane = new FakePane();
	readonly shown = new ShownNote();
	readonly sources = new VariableSources();
	readonly batch = new BatchGate();
	readonly targets = new PreviewTarget();
	readonly writes: string[] = [];
	readonly cached: string[] = [];
	readonly lines: string[] = [];
	readonly ran: unknown[][] = [];
	readonly delivered: string[] = [];
	closed = 0;
	torn = 0;
	/** Holds the answer of the writer until the test calls it. */
	holdWrite = false;
	finishWrite: () => void = () => undefined;
	/** The writer picks Reload before it answers. */
	reloadOnWrite = false;
	restored: Promise<void> = Promise.resolve();
	readonly staged: StagedEdit;
	readonly controller: PreviewController;

	constructor() {
		const writer = {
			write: async (edit: { code: string; reload: () => unknown }) => {
				this.writes.push(edit.code);
				if (this.holdWrite) { await new Promise<void>(done => { this.finishWrite = done; }); }
				if (this.reloadOnWrite) { await edit.reload(); }
				const file = Rig.note('written');
				return { file, index: 0, current: file };
			},
			reread: async () => { const file = Rig.note('reread'); return { file, index: 0, current: file }; },
		};
		const log = { write: (line: string) => { this.lines.push(line); } };
		this.staged = new StagedEdit(
			{ shown: this.shown, setCache: (_uri, note) => { this.cached.push(note.fileName); }, postMessage: m => { this.pane.post(m); } },
			{ start: async () => undefined },
			writer as never,
			{ ask: async () => true },
			log,
		);
		this.controller = new PreviewController({
			delivery: {
				insert: async (_m, close) => { this.delivered.push('insert'); close(); },
				copy: async () => { this.delivered.push('copy'); },
			},
			shown: this.shown,
			staged: this.staged,
			blockEdit: { teardown: async () => { this.torn++; } },
			varSet: {
				showDiffFor: async () => undefined, handleConfirmApply: () => undefined,
				handleCancelApply: () => undefined, handleSaveAsVarSet: async () => undefined,
			},
			width: {
				widen: async () => undefined, restore: () => this.restored, resolveMeasure: () => undefined,
				postVarsHeight: () => { this.pane.post({ command: 'setVarsHeight' }); }, handleVarsHeightChanged: async () => undefined,
			},
			sources: this.sources,
			batch: this.batch,
			pane: this.pane,
			targets: this.targets,
			kinds: new KindPresenter(ARTIFACTS),
			commands: { run: async (...args) => { this.ran.push(args); } },
			errors: { report: () => undefined },
			log,
			session: { editor: undefined, surface: 'editor', onSaved: () => undefined, closePicker: () => { this.closed++; } },
			window: { visibleTextEditors: [], onDidChangeVisibleTextEditors: () => new vscode.Disposable(() => undefined) },
		});
	}

	static note(name: string): ParsedArtifactFile {
		return {
			filePath: `/v/Snippets/${name}.md`, fileName: name, relativePath: `${name}.md`,
			frontmatter: { artifactType: 'Snippet', title: name, language: 'typescript', tags: [] },
			code: 'const answer = 42;', vars: [], blocks: [], ref: { path: `Snippets/${name}.md`, hash: 'h' },
		} as unknown as ParsedArtifactFile;
	}

	/** `'still waiting'` when the promise does not end in time. */
	static race<T>(promise: Promise<T>): Promise<T | 'still waiting'> {
		return Promise.race([promise, new Promise<'still waiting'>(r => setTimeout(() => { r('still waiting'); }, 100))]);
	}

	/** Lets pending promise jobs run. */
	static settle(): Promise<void> { return new Promise(r => setImmediate(r)); }
}

const FOLDER = vscode.Uri.file('/ws');

suite('PreviewController (T6.1)', () => {
	let rig: Rig;
	setup(() => { rig = new Rig(); });

	test('overwrite while the pane still waits for the next note writes nothing', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		rig.pane.mode = 'hold';
		const next = rig.controller.showPreview(Rig.note('two'));
		await rig.pane.send({ command: 'overwrite', code: 'echo x' });
		assert.deepStrictEqual(rig.writes, []);
		rig.pane.release();
		await next;
		await rig.pane.send({ command: 'overwrite', code: 'echo y' });
		assert.deepStrictEqual(rig.writes, ['echo y']);
	});

	for (const reload of [false, true]) {
		test(`a ${reload ? 'Reload' : 'write'} that ends after a switch updates the cache only`, async () => {
			await rig.controller.showPreview(Rig.note('one'));
			rig.holdWrite = true;
			rig.reloadOnWrite = reload;
			const done = rig.pane.send({ command: 'overwrite', code: 'echo x' });
			await Rig.settle();
			await rig.controller.showPreview(Rig.note('two'));
			rig.staged.stageCode('two staged');
			const states = rig.pane.shownStates.length;
			rig.pane.posted = [];
			rig.finishWrite();
			await done;
			assert.strictEqual(rig.shown.current?.note.fileName, 'two');
			assert.deepStrictEqual(rig.pane.commands(), []);
			assert.strictEqual(rig.pane.shownStates.length, states);
			assert.deepStrictEqual(rig.cached, reload ? ['reread', 'written'] : ['written']);
			rig.holdWrite = false; rig.reloadOnWrite = false;
			await rig.pane.send({ command: 'overwrite' });
			assert.strictEqual(rig.writes[1], 'two staged');
		});
	}

	test('a Reload without a switch, then the write, is still the same note', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		rig.reloadOnWrite = true;
		rig.pane.posted = [];
		await rig.pane.send({ command: 'overwrite', code: 'echo x' });
		assert.deepStrictEqual(rig.pane.commands(), ['fileUpdated', 'overwriteDone']);
		assert.strictEqual(rig.shown.current?.note.fileName, 'written');
	});

	test('a failed reveal leaves the old page listened to, with its staged code', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		rig.staged.stageCode('echo kept');
		rig.pane.mode = 'fail';
		await rig.controller.showPreview(Rig.note('two'));
		assert.strictEqual(rig.shown.current?.note.fileName, 'one');
		assert.strictEqual(rig.torn, 1);
		await rig.pane.send({ command: 'overwrite' });
		assert.deepStrictEqual(rig.writes, ['echo kept']);
		await rig.pane.send({ command: 'cancel' });
		assert.strictEqual(rig.pane.ends, 1);
		assert.ok(rig.lines.includes('[pane] reveal FAILED: no pane'));
	});

	test('a multi-block preview that cannot be shown gives the old page its listener back', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		rig.pane.mode = 'hold';
		void rig.controller.showPreview(Rig.note('two'));
		rig.pane.mode = 'fail';
		await rig.controller.showMultiBlockPreview(Rig.note('three'));
		await rig.pane.send({ command: 'cancel' });
		assert.strictEqual(rig.pane.ends, 1);
	});

	test('deliver ends as skipped when the pane cannot be shown', async () => {
		rig.pane.mode = 'fail';
		assert.deepStrictEqual(await Rig.race(rig.controller.deliver(Rig.note('one'), FOLDER)), { kind: 'skipped' });
	});

	test('deliver ends as skipped when another preview overtakes it, as aborted when end does', async () => {
		rig.pane.mode = 'hold';
		const first = rig.controller.deliver(Rig.note('one'), FOLDER);
		void rig.controller.showPreview(Rig.note('two'));
		assert.deepStrictEqual(await Rig.race(first), { kind: 'skipped' });
		const second = rig.controller.deliver(Rig.note('three'), FOLDER);
		void rig.controller.end();
		assert.deepStrictEqual(await Rig.race(second), { kind: 'aborted' });
	});

	test('a shown step waits for its outcome, and a written step does not end the preview', async () => {
		const outcome = rig.controller.deliver(Rig.note('one'), FOLDER);
		await Rig.settle();
		assert.strictEqual(await Rig.race(outcome), 'still waiting');
		assert.strictEqual(rig.batch.destDir?.fsPath, FOLDER.fsPath);
		rig.batch.settle({ kind: 'written', vars: {}, filePath: '/ws/a' });
		assert.strictEqual((await outcome).kind, 'written');
		assert.strictEqual(rig.pane.ends, 0);
	});

	test('cancel skips an armed step and keeps the preview', async () => {
		const outcome = rig.controller.deliver(Rig.note('one'), FOLDER);
		await Rig.settle();
		await rig.pane.send({ command: 'cancel' });
		assert.deepStrictEqual(await Rig.race(outcome), { kind: 'skipped' });
		assert.strictEqual(rig.pane.ends, 0);
	});

	test('end while the pane is still coming: nothing is shown, no target is claimed', async () => {
		rig.pane.mode = 'hold';
		const pending = rig.controller.showPreview(Rig.note('one'));
		void rig.controller.end();
		rig.pane.release();
		await pending;
		assert.deepStrictEqual(rig.pane.shownStates, []);
		assert.strictEqual(rig.targets.get(), undefined);
		assert.strictEqual(rig.shown.current, undefined);
	});

	test('showEmpty with nothing open overtakes nothing; with a preview open it does', async () => {
		rig.pane.mode = 'hold';
		const first = rig.controller.showPreview(Rig.note('one'));
		rig.controller.showEmpty();
		rig.pane.release();
		await first;
		assert.deepStrictEqual(rig.pane.shownStates.map(s => s.kind), ['single']);
		const second = rig.controller.showPreview(Rig.note('two'));
		rig.controller.showEmpty();
		rig.pane.release();
		await second;
		assert.deepStrictEqual(rig.pane.shownStates.map(s => s.kind), ['single', 'empty']);
	});

	test('insert closes preview and list; copy and codeless messages are taken', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		await rig.pane.send({ command: 'copy' });
		await rig.pane.send({ command: 'clearVarSource', name: 7 });
		assert.ok(rig.lines.includes('webview message dropped: wrong shape for clearVarSource'));
		await rig.pane.send({ command: 'insert' });
		assert.deepStrictEqual(rig.delivered, ['copy', 'insert']);
		assert.deepStrictEqual([rig.pane.ends, rig.closed], [1, 1]);
	});

	test('a varsSnapshot with __proto__ is not taken into the values', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		await rig.pane.send({ command: 'varsSnapshot', values: JSON.parse('{"__proto__":"x","VK-a":"1"}') });
		assert.deepStrictEqual(Object.entries(rig.targets.get()!.currentValues()), [['VK-a', '1']]);
	});

	// ── Moved from main-view-integration: the wiring of a preview ──────────────

	test('showPreview itself clears the queue — the wiring, not just clear()', async () => {
		rig.pane.post({ command: 'fileUpdated', artifact: 'A' });
		await rig.controller.showPreview(Rig.note('one'));
		assert.ok(!rig.pane.commands().includes('fileUpdated'));
		assert.deepStrictEqual(rig.pane.order, ['clear', 'reveal', 'show'], 'a waiting message reaches the page that reveal brings back');
	});

	test('Cancel still routes after showPreview — the width probe leaves one live handler', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		assert.strictEqual(rig.pane.listens, 1);
		await rig.pane.send({ command: 'paneMetrics', paneWidth: 1, availWidth: 2 });
		await rig.pane.send({ command: 'cancel' });
		assert.strictEqual(rig.pane.ends, 1);
	});

	test('showPreview re-ensures the view on every render, not once per session', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		await rig.controller.showPreview(Rig.note('one'));
		assert.strictEqual(rig.pane.reveals, 2);
		assert.strictEqual(rig.pane.shownStates.length, 2);
	});

	test('dispose() releases the Variables-pane target (H1.4)', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		assert.notStrictEqual(rig.targets.get(), undefined);
		await rig.controller.end();
		assert.strictEqual(rig.targets.get(), undefined);
	});

	test('a failed ensureHost claims nothing (H1.4)', async () => {
		rig.pane.mode = 'fail';
		await rig.controller.showPreview(Rig.note('one'));
		assert.strictEqual(rig.targets.get(), undefined);
	});

	test('a multi-block preview does not inherit the single-block claim (H1.4)', async () => {
		await rig.controller.showPreview(Rig.note('one'));
		assert.notStrictEqual(rig.targets.get(), undefined);
		await rig.controller.end();
		assert.strictEqual(rig.targets.get(), undefined);
		await rig.controller.showMultiBlockPreview(Rig.note('one'));
		assert.strictEqual(rig.targets.get(), undefined);
		assert.strictEqual(rig.pane.shownStates.at(-1)?.kind, 'multi');
	});
});
