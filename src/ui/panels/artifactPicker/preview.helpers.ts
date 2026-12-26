import * as vscode from 'vscode';

/**
 * Answers whether there is an editor tab open to insert into.
 *
 * `visibleTextEditors`, deliberately **not** `activeTextEditor`: the latter is
 * focus-sensitive and goes `undefined` whenever a webview takes focus, so a
 * button gated on it would vanish exactly while the user is working in the
 * preview pane. "A tab is open" is the question Insert actually depends on,
 * and it is focus-independent.
 *
 * @returns `true` when at least one text editor is visible in the workbench.
 *
 * @example
 * hasVisibleEditor(); // → false in an empty workbench, true with any file open
 */
export function hasVisibleEditor(): boolean {
    return vscode.window.visibleTextEditors.length > 0;
}
