import type { BlockRef } from '../types/delivery.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';

/**
 * One showing of a note. Compare the object, not the note: a reload replaces the note inside it.
 *
 * Pattern: DTO
 *
 * @example
 * const started = shown.current;
 * if (shown.current === started) { … }
 */
export interface Shown {
	/** The block of the note that is on screen. */
	readonly block: BlockRef;
	note: ParsedArtifactFile;
}

/**
 * The note on screen. The parts of a preview ask it, so that none of them needs the controller.
 *
 * Pattern: State (Context)
 *
 * @example
 * const shown = new ShownNote();
 * shown.show(note, { kind: 'single' });
 */
export class ShownNote {
	private showing: Shown | undefined;

	/** The showing of now, `undefined` while no note is on screen. */
	get current(): Shown | undefined { return this.showing; }

	/**
	 * Starts a new showing, also for the note that is on screen already.
	 *
	 * @param note - The note.
	 * @param block - The block of it.
	 * @example
	 * shown.show(note, { kind: 'single' });
	 */
	show(note: ParsedArtifactFile, block: BlockRef): void { this.showing = { note, block }; }

	/**
	 * Ends the showing.
	 *
	 * @example
	 * shown.clear();
	 */
	clear(): void { this.showing = undefined; }
}
