import type * as vscode from 'vscode';
import type { InvocationSurface } from '../types/delivery.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';

/**
 * What one opening of the picker gives its preview.
 *
 * Pattern: DTO
 *
 * @example
 * const session: PreviewSession = { editor, surface: 'editor', onSaved, closePicker };
 */
export interface PreviewSession {
	/** The editor to insert into, as it was when the picker opened. */
	readonly editor: vscode.TextEditor | undefined;
	/** The menu that the user came from; it decides between editor and terminal. */
	readonly surface: InvocationSurface;
	/** The Explorer folder that a template was invoked on. */
	readonly folder?: vscode.Uri | undefined;
	/** Hears that a note was written or read again. */
	readonly onSaved: (uri: vscode.Uri, note: ParsedArtifactFile) => void;
	/** Closes the list. */
	readonly closePicker: () => void;
}
