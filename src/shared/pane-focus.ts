import type { CommandRunner } from '../ports/command-runner.js';

/** Who has the focus once a resize is over. */
export type FocusAfter = 'pane' | 'editor' | 'terminal';

/** The command that gives the focus to each of them. */
const FOCUS_COMMANDS: Record<FocusAfter, string> = {
    pane: 'md-artifacts.mainView.focus',
    editor: 'workbench.action.focusActiveEditorGroup',
    terminal: 'workbench.action.terminal.focus',
};

/**
 * Lends the focus to the side bar for a resize.
 *
 * The resize commands act on the part that has the focus, and a focused webview does not count:
 * the workbench sees only its iframe. The Variables tree is the one element of our container that
 * does count, so it takes the focus for a moment. Guard: `test/pane-resize-host.test.ts`.
 *
 * Pattern: Adapter
 *
 * @example
 * const focus = new PaneFocus(commands);
 * focus.track(variablesTree, main.viewTarget());
 */
export class PaneFocus {
    private variables: { readonly visible: boolean } | undefined;
    private main: { visible(): boolean } | undefined;

    /**
     * @param commands - Runs the focus commands.
     * @example
     * new PaneFocus(new VsCommandRunner(vscode.commands));
     */
    constructor(private readonly commands: CommandRunner) {}

    /**
     * Names the views of our container.
     *
     * @param variables - The tree that takes the focus. `visible` is `false` while its section is collapsed.
     * @param main - The main pane, which tells a collapsed section from another container.
     * @example
     * focus.track(view, main.viewTarget());
     */
    track(variables: { readonly visible: boolean }, main: { visible(): boolean }): void {
        this.variables = variables;
        this.main = main;
    }

    /**
     * Whether the tree can take the focus without a visible change: focusing a collapsed section
     * opens it, and no command closes it again.
     *
     * @returns `false` while the Variables section is collapsed or not shown.
     * @example
     * if (!focus.available()) { return; }
     */
    available(): boolean { return this.variables?.visible === true; }

    /**
     * Gives the focus to the side bar. While it shows another container, that one takes it. A section
     * collapsed during the preview opens again: the pane would keep its preview width otherwise.
     *
     * @returns Resolves once it has the focus.
     * @example
     * await focus.enter();
     */
    async enter(): Promise<void> {
        const ours = this.available() || this.main?.visible() === true;
        await this.commands.run(ours ? 'md-artifacts.variablesView.focus' : 'workbench.action.focusSideBar');
    }

    /**
     * Gives the focus away again. An open picker always gets it; without one that command does nothing.
     *
     * @param to - Who has it when no picker is open.
     * @returns Resolves once the focus has moved.
     * @example
     * await focus.leave('pane');
     */
    async leave(to: FocusAfter): Promise<void> {
        await this.commands.run(FOCUS_COMMANDS[to]);
        await this.commands.run('workbench.action.focusQuickOpen');
    }
}
