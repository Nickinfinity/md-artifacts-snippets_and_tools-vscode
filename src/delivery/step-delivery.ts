import type * as vscode from 'vscode';
import type { BatchOutcome } from '../types/multi-index.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';

/**
 * Delivers the steps of an index run.
 *
 * Pattern: Strategy (port)
 *
 * @example
 * const outcome = await steps.deliver(note, folder);
 */
export interface StepDelivery {
	/**
	 * Offers one note to the user.
	 *
	 * @param note - The note of the step.
	 * @param folder - Where its file goes.
	 * @returns How the step ended. It always ends.
	 * @example
	 * if ((await steps.deliver(note, folder)).kind === 'aborted') { return; }
	 */
	deliver(note: ParsedArtifactFile, folder: vscode.Uri): Promise<BatchOutcome>;
	/**
	 * The run is over.
	 *
	 * @example
	 * steps.end();
	 */
	end(): void;
}
