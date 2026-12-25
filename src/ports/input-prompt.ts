import * as vscode from 'vscode';

/**
 * What an input box asks.
 *
 * Pattern: DTO
 *
 * @example
 * const question: InputQuestion = { prompt: 'New folder name', ignoreFocusOut: true };
 */
export interface InputQuestion {
    readonly title?: string;
    readonly prompt?: string;
    readonly value?: string;
    readonly placeHolder?: string;
    readonly ignoreFocusOut?: boolean;
    /**
     * Checks the text while it is typed.
     *
     * @param text - The text in the box.
     * @returns A text that refuses it, `{ info }` for a line that does not, or `undefined`.
     * @example
     * question.validate?.('host');
     */
    readonly validate?: (text: string) => string | { readonly info: string } | undefined;
}

/**
 * Asks for one line of text.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * const name = await input.ask({ prompt: 'Variable name' });
 */
export interface InputPrompt {
    /**
     * Asks, and waits for the answer.
     *
     * @param question - The question.
     * @returns The text, which may be empty; `undefined` when the box was dismissed.
     * @example
     * await input.ask({ value: 'a.md' });
     */
    ask(question: InputQuestion): Promise<string | undefined>;
}

/**
 * `InputPrompt` over the VS Code input box.
 *
 * Pattern: Adapter
 *
 * @example
 * const input: InputPrompt = new VsInputPrompt(vscode.window);
 */
export class VsInputPrompt implements InputPrompt {
    /**
     * @param window - The part of `vscode.window` it calls.
     * @example
     * new VsInputPrompt(vscode.window);
     */
    constructor(private readonly window: Pick<typeof vscode.window, 'showInputBox'>) {}

    /** @inheritdoc */
    ask({ validate, ...options }: InputQuestion): Promise<string | undefined> {
        return Promise.resolve(this.window.showInputBox(
            validate ? { ...options, validateInput: text => this.verdict(validate(text)) } : options,
        ));
    }

    /**
     * Gives an *Info* answer the severity VS Code wants.
     *
     * @param answer - What the question's validator answered.
     * @returns What `validateInput` returns.
     * @example
     * this.verdict({ info: 'Saved as VK-a' });
     */
    private verdict(answer: ReturnType<NonNullable<InputQuestion['validate']>>): string | vscode.InputBoxValidationMessage | undefined {
        return typeof answer === 'object'
            ? { message: answer.info, severity: vscode.InputBoxValidationSeverity.Info }
            : answer;
    }
}
