/**
 * Adaptive main-pane width: widen the side bar when a preview opens, narrow it back by the same
 * step count when the preview ends (plan §1, VSX-237).
 *
 * VS Code has no way to set the width of a view, only step commands that resize the part that has
 * the focus. So `PaneFocus` lends the focus to the side bar around each run of steps, the page
 * measures itself, and N steps open are undone by N steps back.
 *
 * Accepted limitation, not compensated for: if the user drags the sash while a preview is open, the
 * restore is off by their drag. Do not add a compensating heuristic for this: a wrong correction is
 * worse than a known, honest offset.
 *
 * `vscode`-free: commands run through the injected `CommandRunner` port. What the commands really
 * move is held by `test/pane-resize-host.test.ts`, in a real workbench.
 */

import type { CommandRunner } from '../ports/command-runner.js';
import { MAX_PANE_WIDTH_PX } from '../types/constants.js';
import type { FocusAfter, PaneFocus } from './pane-focus.js';
import type { PaneLayout } from './pane-layout.js';

/**
 * The undocumented workbench command ids this controller drives.
 *
 * **Internal, unversioned VS Code workbench commands** — absent from
 * `@types/vscode` (there is no width/size member on `WebviewView` at all,
 * verified against the stable 1.116.0 typings), found only by enumerating
 * `getCommands(true)` live inside the extension host. A future VS Code
 * release can rename or remove either id with no compile error to catch it.
 * This constant is the **one** place either id may be spelled.
 *
 * Not `increaseViewWidth` / `decreaseViewWidth`: those resize the editor, and since VS Code 1.151
 * the side bar no longer gives way to it.
 */
export const PANE_WIDTH_COMMANDS = {
    widen: 'workbench.action.increaseViewSize',
    narrow: 'workbench.action.decreaseViewSize',
} as const;

/**
 * What the webview can measure about itself; `undefined` when it did not answer.
 *
 * DTO
 */
export interface PaneMetrics {
    /** The pane's own width in CSS px (`window.innerWidth` inside the webview). */
    paneWidth: number;
    /** The screen's available width (`screen.availWidth`) — the stand-in for the VS Code window. */
    availWidth: number;
}

/** Asks the webview to measure itself. Injected; resolves `undefined` on timeout or a dead view. */
export type PaneMeasurer = () => Promise<PaneMetrics | undefined>;

/** Fraction of `availWidth` the pane is widened towards. */
export const TARGET_WIDTH_FRACTION = 1 / 3;

/** Hard ceiling on widen steps, for a target that the steps can hardly reach. */
export const MAX_WIDEN_STEPS = 24;

/** Pause after each widen step so the webview has relaid out before it is re-measured. */
export const SETTLE_MS = 50;

/**
 * Widens the main pane for a preview, then restores it afterwards, by
 * running equal and opposite step counts through an injected command
 * runner.
 *
 * Pattern: Command (invoker)
 *
 * @example
 * const controller = new PaneWidthController(commands, focus, new PaneLayout(), 3);
 * await controller.widenForPreview();
 * await controller.restoreAfterPreview();
 * // runs 3x increaseViewSize, then 3x decreaseViewSize
 */
export class PaneWidthController {
    private readonly steps: number;
    /**
     * `0` means "not currently widened". A non-zero value is both the
     * "already widened" flag and the exact count `restoreAfterPreview` must
     * undo — one stored fact, not two hand-maintained numbers, so symmetry
     * is by construction rather than by keeping two counters in sync.
     */
    private widenedSteps = 0;
    /**
     * The widen under way. Set before its first `await`, because `widenedSteps` is only known at the
     * end: a second `widenForPreview()` (the debounced hover re-renders into one controller) must not
     * widen twice, and a restore has to wait for the count it undoes.
     */
    private widening: Promise<void> | undefined;

    /**
     * @param commands - Runs the workbench commands; this module never imports `vscode`.
     * @param focus - Lends the focus to the side bar around the steps.
     * @param layout - Normalises the step count.
     * @param steps - Configured step count, normalised at construction.
     * @param measure - Asks the webview for its width; without it the steps run open-loop.
     * @example
     * new PaneWidthController(commands, focus, new PaneLayout(), 3);
     */
    constructor(
        private readonly commands: CommandRunner,
        private readonly focus: Pick<PaneFocus, 'available' | 'enter' | 'leave'>,
        layout: PaneLayout,
        steps: number,
        private readonly measure?: PaneMeasurer,
    ) {
        this.steps = layout.steps(steps);
    }

    /**
     * The width to widen towards: one third of the screen, capped.
     *
     * @param availWidth - `screen.availWidth` as reported by the webview.
     * @returns The target width in CSS px.
     * @example
     * this.targetWidthPx(1440); // → 480
     */
    private targetWidthPx(availWidth: number): number {
        return Math.min(availWidth * TARGET_WIDTH_FRACTION, MAX_PANE_WIDTH_PX);
    }

    /**
     * Widens until the pane reaches its target, and counts the steps that moved it.
     *
     * The size of a step is not known in advance, so the first one is measured and the rest run in
     * one go: the picker is without the focus twice for a moment, not once per step.
     *
     * @param measure - Asks the page for its width.
     * @returns How many steps the restore has to undo.
     * @example
     * const used = await this.widenToTarget(measure); // e.g. 4
     */
    private async widenToTarget(measure: PaneMeasurer): Promise<number> {
        const first = await measure();
        if (!first || first.availWidth <= 0) { return 0; }
        const target = this.targetWidthPx(first.availWidth);
        if (first.paneWidth >= target) { return 0; }

        await this.runSteps(PANE_WIDTH_COMMANDS.widen, 1, 'pane');
        const probed = await this.measureFrom(measure, first.paneWidth + 1);
        const step = (probed?.paneWidth ?? 0) - first.paneWidth;
        if (!probed || step <= 0) {
            // The step moved something else, or nobody can tell: take it back.
            await this.runSteps(PANE_WIDTH_COMMANDS.narrow, 1, 'pane');
            return 0;
        }

        const more = Math.min(Math.ceil((target - probed.paneWidth) / step), MAX_WIDEN_STEPS - 1);
        if (more <= 0) { return 1; }
        await this.runSteps(PANE_WIDTH_COMMANDS.widen, more, 'pane');
        const last = await this.measureFrom(measure, target);
        if (!last) { return 1 + more; }
        // At VS Code's own maximum the last steps move nothing and must not be undone.
        return Math.min(1 + more, Math.round((last.paneWidth - first.paneWidth) / step));
    }

    /**
     * Measures once the pane has settled, with one more look after a slow frame.
     *
     * @param measure - Asks the page for its width.
     * @param expected - The width the steps should have reached.
     * @returns What the page answered, `undefined` when it did not.
     * @example
     * const after = await this.measureFrom(measure, 360);
     */
    private async measureFrom(measure: PaneMeasurer, expected: number): Promise<PaneMetrics | undefined> {
        await this.settle();
        const got = await measure();
        if (!got || got.paneWidth >= expected) { return got; }
        await this.settle();
        return await measure() ?? got;
    }

    /**
     * Widens the pane, once per preview. Does nothing while the Variables section is collapsed.
     *
     * @returns Resolves once every step has run. Never rejects.
     * @example
     * await controller.widenForPreview();
     */
    widenForPreview(): Promise<void> {
        if (this.widening) { return this.widening; }
        if (this.widenedSteps > 0 || !this.focus.available()) { return Promise.resolve(); }
        this.widening = this.widen().finally(() => { this.widening = undefined; });
        return this.widening;
    }

    /**
     * Widens to the target, or by the configured steps when nobody can measure.
     *
     * @returns Resolves once `widenedSteps` holds the count.
     * @example
     * await this.widen();
     */
    private async widen(): Promise<void> {
        if (this.measure) {
            this.widenedSteps = await this.widenToTarget(this.measure);
            return;
        }
        if (this.steps > 0) { await this.runSteps(PANE_WIDTH_COMMANDS.widen, this.steps, 'pane'); }
        this.widenedSteps = this.steps;
    }

    /**
     * Applies exactly as many narrow commands as the matching
     * `widenForPreview` applied widen commands, then clears the record. A
     * call with nothing recorded — never widened, or already restored — is
     * a no-op: the defect this guards against is a double restore
     * narrowing a pane nobody re-widened.
     *
     * @param focusAfter - Who has the focus afterwards.
     * @returns Resolves once every step has run (or been swallowed).
     * @example
     * await controller.restoreAfterPreview('editor');
     */
    async restoreAfterPreview(focusAfter: FocusAfter = 'pane'): Promise<void> {
        await this.widening;
        const count = this.widenedSteps;
        if (count === 0) { return; }
        this.widenedSteps = 0;
        await this.runSteps(PANE_WIDTH_COMMANDS.narrow, count, focusAfter);
    }

    /**
     * Waits for the pane to finish relaying out after a step. There is no
     * layout-settled signal to await, so a short fixed pause is the only option.
     *
     * @returns Resolves after {@link SETTLE_MS}.
     * @example
     * await this.settle();
     */
    private settle(): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, SETTLE_MS));
    }

    /**
     * Runs one command several times with the focus in the side bar. A rejection is swallowed: a
     * cosmetic resize must never be the reason a caller's `await` throws.
     *
     * @param commandId - One of {@link PANE_WIDTH_COMMANDS}.
     * @param count - How many times.
     * @param focusAfter - Who has the focus afterwards.
     * @returns Resolves always.
     * @example
     * await this.runSteps(PANE_WIDTH_COMMANDS.widen, 3, 'pane');
     */
    private async runSteps(commandId: string, count: number, focusAfter: FocusAfter): Promise<void> {
        try {
            await this.focus.enter();
            for (let i = 0; i < count; i++) { await this.commands.run(commandId); }
        } catch {
            // Silent and harmless by design.
        }
        await this.focus.leave(focusAfter).catch(() => { /* same */ });
    }
}
