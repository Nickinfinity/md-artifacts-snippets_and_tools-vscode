/**
 * Identifies which code block of an artifact the preview is showing.
 *
 * - `{ kind: 'single' }` — the lone code block of a single-block file.
 * - `{ kind: 'multi', heading }` — the block under the `## <heading>` section of a
 *   multi-block file (first match wins when headings repeat).
 *
 * @example
 * const ref: BlockRef = { kind: 'multi', heading: 'Two' };
 */
export type BlockRef =
    | { kind: 'single' }
    | { kind: 'multi'; heading: string };

/**
 * Which context-menu surface an insert command was invoked from — statically
 * known from the command id that fired (the base id vs. its `.terminal`
 * sibling registered for both-context types), never a live focus read. See
 * `registerInsertCommands` (`insert.command.ts`) for where this is captured.
 */
export type InvocationSurface = 'editor' | 'terminal';

/**
 * Where a delivery ultimately writes the rendered text. Shares
 * `InvocationSurface`'s two literal values today, but is kept as a distinct
 * type: this is the *decision* of `KindPresenter.insertTarget`, not the *input*
 * fact of which menu was clicked.
 */
export type InsertTarget = 'terminal' | 'editor';
