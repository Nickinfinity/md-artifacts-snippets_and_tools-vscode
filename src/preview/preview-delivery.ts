import type { LogSink } from 'md-artifacts-client-lib-ts/core';
import type { Notifier, WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { CreateFile } from '../delivery/create-file.js';
import type { DeliveryAction } from '../delivery/delivery-action.js';
import type { DeliveryFlow } from '../delivery/delivery-flow.js';
import { VariablesSnapshot } from '../delivery/variables-snapshot.js';
import type { KindPresenter } from '../kinds/kind-presenter.js';
import type { BatchGate } from './batch-gate.js';
import type { NoteDelivery } from './note-delivery.js';
import type { PreviewSession } from './preview-session.js';
import type { Shown, ShownNote } from './shown-note.js';

/**
 * What a `PreviewDelivery` works with.
 *
 * Pattern: DTO
 *
 * @example
 * const parts: PreviewDeliveryParts = { shown, flow, insert, terminal, copy, createFile, kinds, batch, session, notifier, log };
 */
export interface PreviewDeliveryParts {
	readonly shown: Pick<ShownNote, 'current'>;
	readonly flow: Pick<DeliveryFlow, 'run'>;
	readonly insert: DeliveryAction;
	readonly terminal: DeliveryAction;
	readonly copy: DeliveryAction;
	readonly createFile: Pick<CreateFile, 'run'>;
	readonly kinds: Pick<KindPresenter, 'isIndex' | 'writesWholeFile' | 'insertTarget'>;
	readonly batch: BatchGate;
	readonly session: PreviewSession;
	readonly notifier: Notifier;
	readonly log: LogSink;
}

/**
 * Delivers what is on screen: insert, terminal, copy or Create File. The message of the page is
 * untrusted; the note and the block come from `ShownNote`, read once when the action starts.
 *
 * Pattern: Strategy (context)
 *
 * @example
 * const delivery: NoteDelivery = new PreviewDelivery(parts);
 */
export class PreviewDelivery implements NoteDelivery {
	/** The note stays on screen while it is rendered or asked about, so a second click would deliver twice. */
	private inserting = false;

	/**
	 * @param parts - The collaborators.
	 * @example
	 * new PreviewDelivery(parts);
	 */
	constructor(private readonly parts: PreviewDeliveryParts) {}

	/** @inheritdoc */
	async insert(message: WebviewMessage, close: () => void): Promise<void> {
		const shown = this.parts.shown.current;
		if (!shown) { return; }
		const { frontmatter } = shown.note;
		// A hovered index still shows Create File; only a run may write it.
		if (this.parts.kinds.isIndex(frontmatter) && !this.parts.batch.isArmed) {
			// Not awaited: the message may stay open.
			void this.parts.notifier.info(vscode.l10n.t('This is a template index — press Enter in the picker to run it.'));
			return;
		}
		if (this.inserting) { return; }
		this.inserting = true;
		try {
			const type = frontmatter.artifactType;
			if (this.parts.kinds.writesWholeFile(type)) {
				await this.createFile(message, shown, close);
				return;
			}
			// 🔒 The one place that picks the terminal: its action does not check the type again.
			const target = this.parts.kinds.insertTarget(type, this.parts.session.surface);
			await this.render(target === 'terminal' ? this.parts.terminal : this.parts.insert, message, shown, close);
		} finally {
			this.inserting = false;
		}
	}

	/** @inheritdoc */
	async copy(message: WebviewMessage): Promise<void> {
		const shown = this.parts.shown.current;
		if (shown) { await this.render(this.parts.copy, message, shown); }
	}

	/**
	 * Renders the note and hands the text to one action.
	 *
	 * @param action - What happens to the text.
	 * @param message - The message of the page.
	 * @param shown - The note and block of the click.
	 * @param rendered - Runs after a successful render, before the delivery.
	 * @returns Resolves once delivered, refused or told.
	 * @example
	 * await this.render(this.parts.copy, message, shown);
	 */
	private async render(action: DeliveryAction, message: WebviewMessage, { note, block }: Shown, rendered?: () => void): Promise<void> {
		const { ref } = note;
		if (!ref) { this.parts.log.write(`[render] no engine meta for ${note.filePath}`); return; }
		await this.parts.flow.run({
			path: ref.path, code: this.codeOf(message, note.code), block,
			values: new VariablesSnapshot(message['vars']).typed(),
			target: { type: note.frontmatter.artifactType, editor: this.parts.session.editor },
		}, action, rendered);
	}

	/**
	 * Writes a workspace file. A step of a run keeps its folder, opens no tab and only settles.
	 *
	 * @param message - The message of the page.
	 * @param shown - The note and block of the click.
	 * @param close - Ends the preview and the list, after a file was written outside a run.
	 * @returns Resolves once it is written, or the user knows why not.
	 * @example
	 * await this.createFile(message, shown, close);
	 */
	private async createFile(message: WebviewMessage, { note, block }: Shown, close: () => void): Promise<void> {
		const { batch, session } = this.parts;
		const values = new VariablesSnapshot(message['vars']).withDefaults(note.vars);
		const result = await this.parts.createFile.run({
			note, block, values, code: this.codeOf(message, note.code),
			destDir: batch.destDir, destUri: session.folder, openAfterWrite: !batch.isArmed,
		});
		if (batch.isArmed) {
			// A failed step must not end the run, so `cancelled` and `error` count as skipped.
			batch.settle(result.kind === 'written' ? { kind: 'written', vars: values, filePath: result.filePath } : { kind: 'skipped' });
			return;
		}
		if (result.kind === 'written') { close(); }
	}

	/**
	 * @param message - The message of the page.
	 * @param saved - The code of the note.
	 * @returns The code of the page, staged edits included; else the code of the note.
	 * @example
	 * this.codeOf({ command: 'copy', code: 'x' }, 'y'); // 'x'
	 */
	private codeOf(message: WebviewMessage, saved: string): string {
		const code = message['code'];
		return typeof code === 'string' ? code : saved;
	}
}
