import * as path from 'node:path';
import { EngineRequestError, type ArtifactGateway, type LogSink } from 'md-artifacts-client-lib-ts/core';
import type { IndexGateway, IndexPlan, IndexStep } from 'md-artifacts-client-lib-ts/features/indexes';
import type { MessageCatalog, Notifier } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { NoteMapper } from '../notes/note-mapper.js';
import type { BatchOutcome, RunTally } from '../types/multi-index.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { DestinationPicker } from './destination-picker.js';
import { FolderBrowser } from './folder-browser.js';
import type { StepDelivery } from './step-delivery.js';

/**
 * What one run needs.
 *
 * Pattern: DTO
 *
 * @example
 * const run: IndexRun = { workspaceRoot, from: 'src/app', steps };
 */
interface IndexRun {
	/** No step writes outside it. */
	readonly workspaceRoot: vscode.Uri;
	/** The clicked folder, workspace-relative POSIX; `''` is the root. */
	readonly from: string;
	readonly steps: StepDelivery;
}

/**
 * Runs a template index: the engine plans it, then each step gets a destination and is delivered,
 * in the order of the index. The flow writes nothing itself.
 *
 * Pattern: Facade
 *
 * @example
 * await new IndexRunFlow(indexes, artifacts, notes, destinations, catalog, notifier, log)
 *     .run(index, { workspaceRoot, from: '', steps });
 */
export class IndexRunFlow {
	/**
	 * @param indexes - Plans an index.
	 * @param artifacts - Reads the note of a step.
	 * @param notes - Turns it into a parsed file.
	 * @param destinations - Asks where a step goes.
	 * @param catalog - Texts of engine codes.
	 * @param notifier - Shows warnings and the result.
	 * @param log - Keeps the warnings.
	 * @example
	 * new IndexRunFlow(indexes, artifacts, notes, destinations, catalog, notifier, log);
	 */
	constructor(
		private readonly indexes: IndexGateway,
		private readonly artifacts: Pick<ArtifactGateway, 'read'>,
		private readonly notes: Pick<NoteMapper, 'toParsed'>,
		private readonly destinations: Pick<DestinationPicker, 'choose'>,
		private readonly catalog: MessageCatalog,
		private readonly notifier: Pick<Notifier, 'warning' | 'info'>,
		private readonly log: LogSink,
	) {}

	/**
	 * Runs the index to its end, shows the result and ends the delivery.
	 *
	 * @param index - The parsed index note.
	 * @param run - The workspace, the clicked folder and the delivery of this run.
	 * @returns Resolves once the run is over; no failure of the engine rejects it.
	 * @example
	 * await flow.run(index, { workspaceRoot, from: 'src', steps });
	 */
	async run(index: ParsedArtifactFile, run: IndexRun): Promise<void> {
		const tally = await this.walk(index.ref?.path, run);
		void this.notifier.info(this.summariseRun(tally));
		run.steps.end();
	}

	/**
	 * Plans and processes every step. A failed plan leaves an empty tally.
	 *
	 * @param indexPath - Vault path of the index; `undefined` when it was not read through the engine.
	 * @param run - The run.
	 * @returns What happened.
	 * @example
	 * const tally = await this.walk(index.ref?.path, run);
	 */
	private async walk(indexPath: string | undefined, run: IndexRun): Promise<RunTally> {
		let written = 0;
		let skipped = 0;
		if (indexPath === undefined) {
			this.log.write('[multiIndex] index has no engine path (not read through the engine); nothing to plan.');
			return { written, skipped, aborted: false };
		}
		let plan: IndexPlan;
		try {
			plan = await this.indexes.plan(indexPath, { mirrorFrom: run.from });
		} catch (error) {
			this.warn(`index could not be planned: ${this.words(error)}`);
			return { written, skipped, aborted: false };
		}
		this.warnRejected(plan.rejected);
		// A Map: a variable name is untrusted and may be `__proto__`.
		const carry = new Map<string, string>();
		for (const step of plan.steps) {
			const result = await this.runStep(step, run, carry);
			if (result === 'aborted') { return { written, skipped, aborted: true }; }
			if (result === 'written') { written++; } else { skipped++; }
		}
		return { written, skipped, aborted: false };
	}

	/**
	 * One step. Whatever it throws skips this step only.
	 *
	 * @param step - The planned step.
	 * @param run - The run.
	 * @param carry - Values of earlier steps; gets those of this one.
	 * @returns How the step ended.
	 * @example
	 * const result = await this.runStep(step, run, carry);
	 */
	private async runStep(step: IndexStep, run: IndexRun, carry: Map<string, string>): Promise<BatchOutcome['kind']> {
		try {
			if (step.skip) { return this.skip(step, this.catalog.error(step.skip)); }
			const note = this.notes.toParsed(await this.artifacts.read(step.path));
			const folder = await this.choose(step, run.workspaceRoot);
			if (!folder) { return 'skipped'; }
			// The last containment check before a workspace write: whatever was chosen (a folder of
			// the engine's plan or of Browse) is tested here, with no await until the delivery.
			if (!FolderBrowser.isWithinRoot(run.workspaceRoot, folder)) {
				return this.skip(step, 'destination is outside the workspace.');
			}
			note.vars = note.vars.map(v => ({ ...v, defaultValue: carry.get(v.name) ?? v.defaultValue }));
			const outcome = await run.steps.deliver(note, folder);
			if (outcome.kind === 'written') {
				for (const [name, value] of Object.entries(outcome.vars)) { carry.set(name, value); }
			}
			return outcome.kind;
		} catch (error) {
			return this.skip(step, this.words(error));
		}
	}

	/**
	 * Asks where a step goes; the mirrored folder of the plan comes first.
	 *
	 * @param step - The step.
	 * @param workspaceRoot - The workspace folder.
	 * @returns The chosen folder, not yet checked, or `undefined` when dismissed.
	 * @example
	 * const folder = await this.choose(step, workspaceRoot);
	 */
	private choose(step: IndexStep, workspaceRoot: vscode.Uri): Promise<vscode.Uri | undefined> {
		return this.destinations.choose({
			workspaceRoot,
			candidates: step.destinations.map(({ folder, mirrored }) => ({
				relPath: folder,
				label: folder === '' ? '/' : folder,
				detail: mirrored ? vscode.l10n.t('Suggested — mirrors the index') : vscode.l10n.t('From the index'),
			})),
			targetName: path.posix.basename(step.path),
		});
	}

	/**
	 * Tells why a step does not run.
	 *
	 * @param step - The step.
	 * @param reason - Words for the user.
	 * @returns `'skipped'`.
	 * @example
	 * return this.skip(step, 'destination is outside the workspace.');
	 */
	private skip(step: IndexStep, reason: string): 'skipped' {
		this.warn(`"${step.link}" skipped: ${reason}`);
		return 'skipped';
	}

	/**
	 * One warning for all refused links, not one popup each.
	 *
	 * @param rejected - The refused links, in the order of the index.
	 * @example
	 * this.warnRejected(plan.rejected);
	 */
	private warnRejected(rejected: IndexPlan['rejected']): void {
		if (rejected.length === 0) { return; }
		const detail = rejected.map(r => `${r.link} (${this.catalog.error({ code: r.code, params: {} })})`).join('; ');
		const noun = rejected.length === 1 ? 'entry' : 'entries';
		this.warn(`${rejected.length} ${noun} skipped: ${detail}`);
	}

	/**
	 * Logs and shows one warning of the run.
	 *
	 * @param message - The reason, naming what it is about.
	 * @example
	 * this.warn('"a" skipped: destination is outside the workspace.');
	 */
	private warn(message: string): void {
		this.log.write(`[multiIndex] ${message}`);
		void this.notifier.warning(vscode.l10n.t('Multi-Template: {0}', message));
	}

	/**
	 * Words for a thrown value: an engine error through the catalog, anything else its message.
	 *
	 * @param error - What was thrown.
	 * @returns Text safe to show.
	 * @example
	 * this.words(new Error('disk full')); // 'disk full'
	 */
	private words(error: unknown): string {
		if (error instanceof EngineRequestError) { return this.catalog.error(error.data); }
		return error instanceof Error ? error.message : String(error);
	}

	/**
	 * @param tally - The counts of a run.
	 * @returns The closing message.
	 * @example
	 * this.summariseRun({ written: 1, skipped: 0, aborted: false }); // 'Multi-Template: 1 file written, 0 skipped.'
	 */
	private summariseRun(tally: RunTally): string {
		const fileWord = tally.written === 1 ? 'file' : 'files';
		const suffix = tally.aborted ? ' Run cancelled.' : '';
		return `Multi-Template: ${tally.written} ${fileWord} written, ${tally.skipped} skipped.${suffix}`;
	}
}
