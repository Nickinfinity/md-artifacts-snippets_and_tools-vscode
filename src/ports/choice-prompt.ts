import type * as vscode from 'vscode';

/**
 * What a pick list asks.
 *
 * Pattern: DTO
 *
 * @example
 * const question: ChoiceQuestion = { placeHolder: 'What do you want to add?' };
 */
export interface ChoiceQuestion {
    readonly title?: string;
    readonly placeHolder?: string;
    readonly ignoreFocusOut?: boolean;
}

/**
 * Asks for one of several items.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * const picked = await choice.ask(items, { title: 'Destination' });
 */
export interface ChoicePrompt {
    /**
     * Asks, and waits for the answer.
     *
     * @param items - The caller's own items.
     * @param question - The question.
     * @returns The picked item itself, or `undefined` when the list was dismissed.
     * @example
     * await choice.ask([{ label: 'a' }], {});
     */
    ask<Item extends vscode.QuickPickItem>(items: readonly Item[], question: ChoiceQuestion): Promise<Item | undefined>;
}

/**
 * `ChoicePrompt` over the VS Code quick pick.
 *
 * Pattern: Adapter
 *
 * @example
 * const choice: ChoicePrompt = new VsChoicePrompt(vscode.window);
 */
export class VsChoicePrompt implements ChoicePrompt {
    /**
     * @param window - The part of `vscode.window` it calls.
     * @example
     * new VsChoicePrompt(vscode.window);
     */
    constructor(private readonly window: Pick<typeof vscode.window, 'showQuickPick'>) {}

    /** @inheritdoc */
    ask<Item extends vscode.QuickPickItem>(items: readonly Item[], question: ChoiceQuestion): Promise<Item | undefined> {
        return Promise.resolve(this.window.showQuickPick(items, question));
    }
}
