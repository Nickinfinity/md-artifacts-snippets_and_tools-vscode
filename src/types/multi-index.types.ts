/**
 * Contract types for **template indexes** — a `writesFile` artifact carrying
 * `index: true`, whose body links sibling artifacts that a single run scaffolds.
 *
 * Deliberately `vscode`-free (`CLAUDE.md`: no `vscode` imports in `src/types/`).
 * What needs a `Uri` lives beside the class that uses it, in `delivery/`.
 */

/**
 * One offered destination folder, workspace-folder-relative (POSIX, `''` = workspace root).
 *
 * Pattern: DTO
 *
 * @example
 * { relPath: 'src/app/dir_1', label: 'src/app/dir_1', detail: 'Suggested — mirrors the index' }
 */
export interface DestCandidate {
    /** Workspace-folder-relative POSIX path; `''` means the workspace root. */
    readonly relPath: string;
    /** QuickPick label — the path as shown, or `/` for the workspace root. */
    readonly label: string;
    /** QuickPick detail — `'Suggested — mirrors the index'` or `'From the index'`. */
    readonly detail: string;
}

/**
 * How one step finished — the value the batch gate resolves with.
 *
 * `written` carries the submitted values so the runner can extend its carry-over
 * map; `skipped` advances to the next step; `aborted` ends the run.
 *
 * @example
 * const outcome: BatchOutcome = { kind: 'written', vars: { 'VK-a': '1' }, filePath: '/ws/a.ts' };
 */
export type BatchOutcome =
    | { readonly kind: 'written'; readonly vars: Record<string, string>; readonly filePath: string }
    | { readonly kind: 'skipped' }
    | { readonly kind: 'aborted' };

/**
 * Tally for the closing notification.
 *
 * Pattern: DTO
 *
 * @example
 * { written: 3, skipped: 0, aborted: false }
 */
export interface RunTally {
    /** Files successfully written during the run. */
    readonly written: number;
    /** Steps the user skipped, or that failed their own validation. */
    readonly skipped: number;
    /** `true` when the run ended early because the preview panel was closed. */
    readonly aborted: boolean;
}
