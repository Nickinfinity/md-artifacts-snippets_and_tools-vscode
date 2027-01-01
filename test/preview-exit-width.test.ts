import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { BatchGate } from '../src/preview/batch-gate.js';
import { PreviewController, type PreviewControllerParts } from '../src/preview/preview-controller.js';
import { ShownNote } from '../src/preview/shown-note.js';
import type { PreviewPane } from '../src/preview/preview-pane.js';
import { VariableSources } from '../src/preview/variable-sources.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { ARTIFACTS, EDIT_ARTIFACT_COMMAND_ID } from '../src/types/constants.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';

/**
 * Edit must not open the form while the width restore is still stepping: `decreaseViewSize` acts
 * on the focused part, so the remaining steps would shrink the editor group.
 */
suite('preview exit — width restore completes before Edit opens the form', () => {
	test('handleFullEdit awaits the restore before executing the edit command', async () => {
		let restored: () => void = () => undefined;
		const ran: unknown[][] = [];
		let send: (command: string) => unknown = () => undefined;
		const pane: PreviewPane = {
			reveal: async () => undefined, show: () => undefined, post: () => undefined, clear: () => undefined, end: () => undefined,
			listen: router => { send = command => router.route({ command }); return new vscode.Disposable(() => undefined); },
		};
		const parts: Partial<PreviewControllerParts> = {
			pane,
			shown: new ShownNote(),
			sources: new VariableSources(),
			batch: new BatchGate(),
			kinds: new KindPresenter(ARTIFACTS),
			staged: { reset: () => undefined, handleEditBlock: async () => undefined, handleOverwrite: async () => undefined },
			blockEdit: { teardown: async () => undefined },
			targets: { set: () => () => undefined },
			width: {
				widen: async () => undefined, postVarsHeight: () => undefined, resolveMeasure: () => undefined,
				handleVarsHeightChanged: async () => undefined, restore: () => new Promise<void>(done => { restored = done; }),
			},
			commands: { run: async (...args) => { ran.push(args); } },
			log: { write: () => undefined },
			errors: { report: () => undefined },
			window: { visibleTextEditors: [], onDidChangeVisibleTextEditors: () => new vscode.Disposable(() => undefined) },
		};
		// A stand-in with only the parts this path touches.
		const controller = new PreviewController(parts as PreviewControllerParts);
		await controller.showPreview({ filePath: '/v/a.md', fileName: 'a', frontmatter: { artifactType: 'Snippet' } } as ParsedArtifactFile);
		void send('fullEdit');
		await new Promise(r => setImmediate(r));
		assert.deepStrictEqual(ran, [], 'the form opened while the pane was still narrowing');
		restored();
		await new Promise(r => setImmediate(r));
		assert.deepStrictEqual(ran, [[EDIT_ARTIFACT_COMMAND_ID, '/v/a.md']]);
	});
});
