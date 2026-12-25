import type * as vscode from 'vscode';

/**
 * Runs a VS Code command by id.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * await commands.run('setContext', 'md-artifacts.previewActive', true);
 */
export interface CommandRunner {
    /**
     * Runs the command.
     *
     * @param id - The command id.
     * @param args - What the command takes.
     * @returns What the command answers.
     * @example
     * await commands.run('md-artifacts.settings');
     */
    run(id: string, ...args: readonly unknown[]): Promise<unknown>;
}

/**
 * `CommandRunner` over VS Code.
 *
 * Pattern: Adapter
 *
 * @example
 * const commands: CommandRunner = new VsCommandRunner(vscode.commands);
 */
export class VsCommandRunner implements CommandRunner {
    /**
     * @param commands - The part of `vscode.commands` it calls.
     * @example
     * new VsCommandRunner(vscode.commands);
     */
    constructor(private readonly commands: Pick<typeof vscode.commands, 'executeCommand'>) {}

    /** @inheritdoc */
    run(id: string, ...args: readonly unknown[]): Promise<unknown> {
        return Promise.resolve(this.commands.executeCommand(id, ...args));
    }
}
