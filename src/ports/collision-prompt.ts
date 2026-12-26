import * as vscode from 'vscode';

/**
 * What to do with a file that exists; dismissing is no choice.
 *
 * Pattern: Value Object
 *
 * @example
 * const choice: CollisionChoice = 'rename';
 */
export type CollisionChoice = 'overwrite' | 'rename';

/**
 * Asks what to do with a file that exists: overwrite, rename or nothing.
 *
 * Pattern: Adapter (port)
 *
 * @example
 * if (await collisions.ask('a.ts') === 'overwrite') { replace(); }
 */
export interface CollisionPrompt {
    /**
     * Asks, and waits for the answer.
     *
     * @param name - The name of the file in the way.
     * @returns The choice; `undefined` when the question was cancelled.
     * @example
     * await collisions.ask('a.ts');
     */
    ask(name: string): Promise<CollisionChoice | undefined>;
}

/**
 * `CollisionPrompt` over the VS Code modal.
 *
 * Pattern: Adapter
 *
 * @example
 * const collisions: CollisionPrompt = new VsCollisionPrompt(vscode.window);
 */
export class VsCollisionPrompt implements CollisionPrompt {
    /**
     * @param window - The part of `vscode.window` it calls.
     * @example
     * new VsCollisionPrompt(vscode.window);
     */
    constructor(private readonly window: Pick<typeof vscode.window, 'showWarningMessage'>) {}

    /** @inheritdoc */
    async ask(name: string): Promise<CollisionChoice | undefined> {
        const overwrite = vscode.l10n.t('Overwrite');
        const rename = vscode.l10n.t('Rename');
        const choice = await this.window.showWarningMessage(
            vscode.l10n.t('"{0}" already exists in that folder.', name), { modal: true }, overwrite, rename);
        if (choice === overwrite) { return 'overwrite'; }
        return choice === rename ? 'rename' : undefined;
    }
}
