import type * as vscode from 'vscode';

/**
 * Reads and writes the clipboard.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * await clipboard.write('ls -la');
 */
export interface Clipboard {
    /**
     * Reads the clipboard.
     *
     * @returns Its text, untrusted; empty when it holds no text.
     * @example
     * await clipboard.read();
     */
    read(): Promise<string>;

    /**
     * Replaces the clipboard.
     *
     * @param text - The new content.
     * @returns Resolves when written.
     * @example
     * await clipboard.write('a');
     */
    write(text: string): Promise<void>;
}

/**
 * `Clipboard` over VS Code.
 *
 * Pattern: Adapter
 *
 * @example
 * const clipboard: Clipboard = new VsClipboard(vscode.env);
 */
export class VsClipboard implements Clipboard {
    /**
     * @param env - The part of `vscode.env` it calls.
     * @example
     * new VsClipboard(vscode.env);
     */
    constructor(private readonly env: Pick<typeof vscode.env, 'clipboard'>) {}

    /** @inheritdoc */
    read(): Promise<string> {
        return Promise.resolve(this.env.clipboard.readText());
    }

    /** @inheritdoc */
    write(text: string): Promise<void> {
        return Promise.resolve(this.env.clipboard.writeText(text));
    }
}
