import * as vscode from 'vscode';
import type { Html } from 'md-artifacts-client-lib-ts/vscode';
import type { HtmlPart } from '../shared/html-part.js';
import type { ApplyChange, VarSetDiff } from '../types/varset.types.js';

/**
 * The apply confirmation: a table of every change (filled, overridden, kept) with Apply and Cancel
 * buttons, which post `confirmApply` or `cancelApply`. The class names are styled in
 * `src/ui/varset.css`.
 *
 * Pattern: Composite (leaf)
 *
 * @example
 * new VarSetDiffView(new Html()).html({ changes, subSetName: 'Local Dev' });
 */
export class VarSetDiffView implements HtmlPart<VarSetDiff> {

    /**
     * Takes the escaping.
     *
     * @param escaper - Escapes every text of the model and every label.
     * @example
     * new VarSetDiffView(new Html());
     */
    constructor(private readonly escaper: Html) {}

    /**
     * Writes the fragment that replaces the inputs of the variables section.
     *
     * @param model - The changes and the heading of the set; all texts come from the vault and are untrusted.
     * @returns The HTML, every text escaped.
     * @example
     * view.html({ changes: [{ name: 'VK-host', before: '', after: 'b', action: 'filled' }], subSetName: 'Dev' });
     */
    html(model: VarSetDiff): string {
        const e = (text: string): string => this.escaper.escape(text);

        const rowsHtml = model.changes.map(c => {
            const oldCell = c.before === ''
                ? '<span class="empty">∅</span>'
                : `<code>${e(c.before)}</code>`;
            const newCell = c.after === ''
                ? '<span class="empty">∅</span>'
                : `<code>${e(c.after)}</code>`;
            const klass = `diff-${c.action}`;
            const statusLabel = e(this.actionLabel(c.action));
            return /* html */`
        <tr class="${klass}">
          <td><code>${e(c.name)}</code></td>
          <td>${oldCell}</td>
          <td>${newCell}</td>
          <td>${statusLabel}</td>
        </tr>`;
        }).join('');

        return /* html */`
    <div class="varset-diff" data-varset-diff>
      <p class="varset-diff-title">${e(vscode.l10n.t('Apply "{0}"?', model.subSetName))}</p>
      <table class="varset-diff-table">
        <thead>
          <tr>
            <th>${e(vscode.l10n.t('Variable'))}</th>
            <th>${e(vscode.l10n.t('Current'))}</th>
            <th>${e(vscode.l10n.t('New'))}</th>
            <th>${e(vscode.l10n.t('Status'))}</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div class="actions">
        <button class="btn btn-insert"    id="varSetApplyBtn">${e(vscode.l10n.t('Apply'))}</button>
        <button class="btn btn-cancel"    id="varSetCancelBtn">${e(vscode.l10n.t('Cancel'))}</button>
      </div>
    </div>`;
    }

    /**
     * The localised label of a change. Three literal calls, not `l10n.t(action)`: the bundle
     * extractor cannot see a variable key.
     *
     * @param action - What happened to the value.
     * @returns The label.
     * @example
     * this.actionLabel('filled');
     */
    private actionLabel(action: ApplyChange['action']): string {
        switch (action) {
            case 'filled': return vscode.l10n.t('filled');
            case 'overridden': return vscode.l10n.t('overridden');
            case 'kept': return vscode.l10n.t('kept');
        }
    }
}
