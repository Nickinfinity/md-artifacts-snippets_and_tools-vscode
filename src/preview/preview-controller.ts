import type { ErrorReporter, LogSink } from 'md-artifacts-client-lib-ts/core';
import { MessageRouter, type MessageHandler, type WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';
import type * as vscode from 'vscode';
import { VariablesSnapshot } from '../delivery/variables-snapshot.js';
import { WebviewAction } from '../shared/webview-action.js';
import { EDIT_ARTIFACT_COMMAND_ID } from '../types/constants.js';
import type { BatchOutcome } from '../types/multi-index.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { BlockRef } from '../types/delivery.types.js';
import type { FocusAfter } from '../shared/pane-focus.js';
import type { StepDelivery } from '../delivery/step-delivery.js';
import type { KindPresenter } from '../kinds/kind-presenter.js';
import type { CommandRunner } from '../ports/command-runner.js';
import type { BatchGate } from './batch-gate.js';
import type { BlockEditSession } from './block-edit-session.js';
import type { NoteDelivery } from './note-delivery.js';
import type { PreviewPane } from './preview-pane.js';
import type { PreviewSession } from './preview-session.js';
import type { PreviewTarget } from './preview-target.js';
import type { PreviewWidth } from './preview-width.js';
import type { ShownNote } from './shown-note.js';
import type { StagedEdit } from './staged-edit.js';
import type { VarSetPanel } from './var-set-panel.js';
import type { VariableSources } from './variable-sources.js';

/**
 * What a preview is made of.
 *
 * Pattern: DTO
 *
 * @example
 * new PreviewController({ delivery, shown, staged, blockEdit, varSet, width, sources, batch, pane, targets, kinds, commands, errors, log, session, window });
 */
export interface PreviewControllerParts {
	readonly delivery: NoteDelivery;
	readonly shown: ShownNote;
	readonly staged: Pick<StagedEdit, 'reset' | 'handleEditBlock' | 'handleOverwrite'>;
	readonly blockEdit: Pick<BlockEditSession, 'teardown'>;
	readonly varSet: Pick<VarSetPanel, 'showDiffFor' | 'handleConfirmApply' | 'handleCancelApply' | 'handleSaveAsVarSet'>;
	readonly width: Pick<PreviewWidth, 'widen' | 'restore' | 'resolveMeasure' | 'postVarsHeight' | 'handleVarsHeightChanged'>;
	readonly sources: VariableSources;
	readonly batch: BatchGate;
	readonly pane: PreviewPane;
	readonly targets: Pick<PreviewTarget, 'set'>;
	readonly kinds: Pick<KindPresenter, 'writesWholeFile' | 'isTerminalOnly'>;
	readonly commands: CommandRunner;
	readonly errors: ErrorReporter;
	readonly log: LogSink;
	readonly session: PreviewSession;
	readonly window: Pick<typeof vscode.window, 'visibleTextEditors' | 'onDidChangeVisibleTextEditors'>;
}

/**
 * Coordinates the parts of one preview: which note is shown, which message goes where, and the end.
 * The rules of each part stay in the part.
 *
 * Pattern: Mediator
 *
 * @example
 * const preview = new PreviewController(parts);
 * await preview.showPreview(note);
 */
export class PreviewController implements StepDelivery {
	/** True from the first page shown until {@link end}. */
	private open = false;
	/** Counts the calls that replace what is shown; an older call that wakes up sees it is old. */
	private turn = 0;
	/** True while an index step waits for its page. */
	private stepWaits = false;
	private listening: vscode.Disposable | undefined;
	private editors: vscode.Disposable | undefined;
	/** Releases this preview's claim on the Variables pane. */
	private releaseTarget: (() => void) | undefined;
	/** Latest values the page reported, so `currentValues()` can answer at once. */
	private values: Readonly<Record<string, string>> = {};
	/** The restore of the last {@link end}. */
	private narrowed: Promise<void> = Promise.resolve();
	private readonly router: MessageRouter;

	/**
	 * @param parts - See {@link PreviewControllerParts}.
	 * @example
	 * new PreviewController(parts);
	 */
	constructor(private readonly parts: PreviewControllerParts) {
		this.router = new MessageRouter(this.actions(), parts.errors, parts.log);
	}

	/**
	 * Shows one block of a note, with its inputs. A failed reveal changes nothing.
	 *
	 * @param note - The note, or block-adapted note.
	 * @param block - Which block of the file it is.
	 * @returns Resolves once shown, or given up.
	 * @example
	 * await preview.showPreview(note);
	 */
	async showPreview(note: ParsedArtifactFile, block: BlockRef = { kind: 'single' }): Promise<void> {
		const turn = this.overtake();
		// A message of the page names no note, so none is taken while the note changes.
		this.stopListening();
		if (!await this.reveal(turn)) { return; }
		// ── One step without a wait: note, block and page change together ──
		const { blockEdit, staged, sources, shown, pane, width, log } = this.parts;
		void blockEdit.teardown();
		staged.reset();
		sources.clear();
		shown.show(note, block);
		this.claimTarget();
		pane.show({
			kind: 'single', artifact: note, varSources: sources.all(), insertAvailable: this.hasEditor(),
		});
		this.listen();
		this.watchEditors(note);
		width.postVarsHeight();
		void width.widen();
		log.write(`[pane] preview → ${note.fileName}`);
	}

	/**
	 * Shows all blocks of a note, read only. That page sends nothing.
	 *
	 * @param note - The multi-block note.
	 * @returns Resolves once shown, or given up.
	 * @example
	 * await preview.showMultiBlockPreview(note);
	 */
	async showMultiBlockPreview(note: ParsedArtifactFile): Promise<void> {
		if (!await this.reveal(this.overtake())) { return; }
		this.parts.pane.show({ kind: 'multi', artifact: note });
		void this.parts.width.widen();
		this.parts.log.write(`[pane] multi-block preview → ${note.fileName} (${note.blocks.length} blocks)`);
	}

	/**
	 * Shows the empty page of an open preview.
	 *
	 * @example
	 * preview.showEmpty();
	 */
	showEmpty(): void {
		if (!this.open) { return; }
		this.overtake();
		this.parts.pane.show({ kind: 'empty' });
	}

	/** @inheritdoc */
	deliver(note: ParsedArtifactFile, folder: vscode.Uri): Promise<BatchOutcome> {
		const outcome = this.parts.batch.arm(folder);
		this.showPreview(note).catch((error: unknown) => {
			this.parts.log.write(`[pane] preview FAILED: ${(error as Error).message}`);
			this.parts.batch.settle({ kind: 'skipped' });
		});
		// Set after the call: its own `overtake` must not skip this step.
		this.stepWaits = true;
		return outcome;
	}

	/**
	 * Ends the preview and gives the pane back. A call that still waits shows nothing.
	 *
	 * @param focusAfter - Who has the focus once the pane is narrow again.
	 * @returns Resolves once it is. Whatever opens next and takes the focus waits for it.
	 * @example
	 * await preview.end();
	 */
	end(focusAfter: FocusAfter = 'pane'): Promise<void> {
		// First, so that `overtake` does not call the step skipped.
		this.parts.batch.settle({ kind: 'aborted' });
		this.overtake();
		if (!this.open) { return this.narrowed; }
		this.open = false;
		// Here and in no teardown hook: a hidden pane is not an end.
		this.releaseTarget?.();
		this.releaseTarget = undefined;
		void this.parts.blockEdit.teardown();
		this.stopListening();
		this.editors?.dispose();
		this.editors = undefined;
		this.parts.shown.clear();
		this.narrowed = this.parts.width.restore(focusAfter);
		this.parts.pane.end();
		return this.narrowed;
	}

	/**
	 * Makes every waiting call old, and ends a step that waits for its page.
	 *
	 * @returns The number of the new call.
	 * @example
	 * const turn = this.overtake();
	 */
	private overtake(): number {
		if (this.stepWaits) {
			this.stepWaits = false;
			this.parts.batch.settle({ kind: 'skipped' });
		}
		return ++this.turn;
	}

	/**
	 * Brings the pane. When it does not come, the page that is there is listened to again.
	 *
	 * @param turn - The number of the call.
	 * @returns `false` when the pane did not come, or a newer call took over.
	 * @example
	 * if (!await this.reveal(turn)) { return; }
	 */
	private async reveal(turn: number): Promise<boolean> {
		this.parts.pane.clear();
		try {
			await this.parts.pane.reveal();
		} catch (error) {
			this.parts.log.write(`[pane] reveal FAILED: ${(error as Error).message}`);
			if (turn === this.turn) {
				if (this.parts.shown.current) { this.listen(); }
				this.overtake();
			}
			return false;
		}
		if (turn !== this.turn) { return false; }
		this.stepWaits = false;
		if (!this.open) {
			this.open = true;
			this.parts.log.write('[pane] preview session opened');
		}
		return true;
	}

	/**
	 * Takes the messages of the page.
	 *
	 * @example
	 * this.listen();
	 */
	private listen(): void {
		this.stopListening();
		this.listening = this.parts.pane.listen(this.router);
	}

	/**
	 * Takes no more messages.
	 *
	 * @example
	 * this.stopListening();
	 */
	private stopListening(): void {
		this.listening?.dispose();
		this.listening = undefined;
	}

	/**
	 * One action for each command of the preview page.
	 *
	 * @returns The actions.
	 * @example
	 * new MessageRouter(this.actions(), errors, log);
	 */
	private actions(): MessageHandler[] {
		const { delivery, staged, width, varSet, sources } = this.parts;
		return [
			new WebviewAction('insert', message => delivery.insert(message, () => {
				void this.end();
				this.parts.session.closePicker();
			})),
			new WebviewAction('copy', message => delivery.copy(message)),
			new WebviewAction('fullEdit', () => this.fullEdit()),
			new WebviewAction('editBlock', () => staged.handleEditBlock()),
			new WebviewAction('overwrite', message => staged.handleOverwrite(message)),
			new WebviewAction('paneMetrics', message => { width.resolveMeasure(message); }),
			new WebviewAction('varsHeightChanged', message => width.handleVarsHeightChanged(message)),
			new WebviewAction('cancel', () => { this.cancel(); }),
			new WebviewAction('confirmApply', () => { varSet.handleConfirmApply(); }),
			new WebviewAction('cancelApply', () => { varSet.handleCancelApply(); }),
			new WebviewAction<WebviewMessage & { readonly name: string }>(
				'clearVarSource',
				message => { sources.remove(message.name); },
				(message): message is WebviewMessage & { readonly name: string } => typeof message['name'] === 'string',
			),
			new WebviewAction('varsSnapshot', message => { this.values = new VariablesSnapshot(message['values']).typed(); }),
		];
	}

	/**
	 * Cancel: skips the step of an index run, else ends the preview.
	 *
	 * @example
	 * this.cancel();
	 */
	private cancel(): void {
		if (this.parts.batch.isArmed) { this.parts.batch.settle({ kind: 'skipped' }); return; }
		void this.end();
	}

	/**
	 * Opens the note in the edit form. The preview ends first, and the form opens after the pane is
	 * narrow: it takes the focus, and the resize commands act on the focused part.
	 *
	 * @returns Resolves once the command is started.
	 * @example
	 * await this.fullEdit();
	 */
	private async fullEdit(): Promise<void> {
		const note = this.parts.shown.current?.note;
		if (!note) { return; }
		const { filePath } = note;
		await this.end();
		void this.parts.commands.run(EDIT_ARTIFACT_COMMAND_ID, filePath);
	}

	/**
	 * Registers this preview as the target of the Variables pane.
	 *
	 * @example
	 * this.claimTarget();
	 */
	private claimTarget(): void {
		const { targets, varSet } = this.parts;
		this.releaseTarget?.();
		this.releaseTarget = targets.set({
			applyVarSet: ref => { void varSet.showDiffFor(ref, this.values); },
			currentValues: () => ({ ...this.values }),
			saveAsSet: values => varSet.handleSaveAsVarSet({ values }),
		});
	}

	/**
	 * Whether a tab is open to insert into. Not the active editor: a focused page has none.
	 *
	 * @returns `true` with at least one visible editor.
	 * @example
	 * this.hasEditor();
	 */
	private hasEditor(): boolean { return this.parts.window.visibleTextEditors.length > 0; }

	/**
	 * Keeps the Insert button in step with the open tabs, for the types that insert into an editor.
	 *
	 * @param note - The note on screen.
	 * @example
	 * this.watchEditors(note);
	 */
	private watchEditors(note: ParsedArtifactFile): void {
		this.editors?.dispose();
		this.editors = undefined;
		const type = note.frontmatter.artifactType;
		if (!type || this.parts.kinds.writesWholeFile(type) || this.parts.kinds.isTerminalOnly(type)) { return; }
		this.editors = this.parts.window.onDidChangeVisibleTextEditors(() => {
			this.parts.pane.post({ command: 'setInsertAvailable', value: this.hasEditor() });
		});
	}
}
