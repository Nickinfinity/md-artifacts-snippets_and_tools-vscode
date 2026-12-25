import type * as vscode from 'vscode';

/**
 * Gives the terminal to send to, and says whether one is active.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * if (terminals.hasActive()) { terminals.target().show(); }
 */
export interface Terminals {
    /**
     * The terminal to send to. It creates one when none is active, so ask only once a send is certain.
     *
     * @returns The active terminal, or a new one.
     * @example
     * terminals.target().show();
     */
    target(): Pick<vscode.Terminal, 'sendText' | 'show'>;

    /**
     * Looks without creating one.
     *
     * @returns `true` when a terminal is active.
     * @example
     * terminals.hasActive();
     */
    hasActive(): boolean;
}

/**
 * `Terminals` over VS Code.
 *
 * Pattern: Adapter
 *
 * @example
 * const terminals: Terminals = new VsTerminals(vscode.window);
 */
export class VsTerminals implements Terminals {
    /**
     * @param window - The part of `vscode.window` it calls; read at each call, so it stays current.
     * @example
     * new VsTerminals(vscode.window);
     */
    constructor(private readonly window: Pick<typeof vscode.window, 'activeTerminal' | 'createTerminal'>) {}

    /** @inheritdoc */
    target(): Pick<vscode.Terminal, 'sendText' | 'show'> {
        return this.window.activeTerminal ?? this.window.createTerminal('MD Artifacts');
    }

    /** @inheritdoc */
    hasActive(): boolean {
        return this.window.activeTerminal !== undefined;
    }
}
