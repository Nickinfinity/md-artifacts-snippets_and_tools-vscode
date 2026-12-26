import * as vscode from 'vscode';
import { EngineRequestError, type ErrorReporter } from 'md-artifacts-client-lib-ts/core';
import type { RenderResult } from 'md-artifacts-client-lib-ts/features/rendering';
import type { ConfirmPrompt } from 'md-artifacts-client-lib-ts/vscode';
import type { KindPresenter } from '../kinds/kind-presenter.js';
import type { Terminals } from '../ports/terminals.js';
import type { ArtifactType } from '../types/parsed-artifact.types.js';
import type { DeliveryAction, DeliveryTarget } from './delivery-action.js';

/** Bracketed-paste start marker — tells the receiving program "literal text follows". */
const BRACKETED_PASTE_START = '\x1b[200~';
/** Bracketed-paste end marker. */
const BRACKETED_PASTE_END = '\x1b[201~';
/** Longest single preview line shown in the confirm modal before truncation. */
const CONFIRM_PREVIEW_LINE_MAX = 200;
/** Longest run of leading lines shown in the confirm modal's preview. */
const CONFIRM_PREVIEW_LINE_COUNT = 3;

/**
 * Sends a rendered text to a terminal, without pressing Enter.
 *
 * 🔒 Text the engine flags `containsEscape` is refused before the question and
 * before any terminal exists (D-11). The flag speaks of the engine's text, never
 * of the paste markers added here, which carry ESC themselves. No control
 * character is looked for here but the line feed.
 *
 * Several lines are asked about first and pasted as one block (bracketed paste),
 * so that nothing runs before the user presses Enter.
 *
 * ponytail: assumes the receiving program has bracketed paste enabled (bash 4.4+,
 * zsh, fish, the CLI agents). With it off, the markers show and each line runs;
 * the extension host cannot detect that, which is why the question stays.
 *
 * Pattern: Strategy (concrete)
 *
 * @example
 * const action: DeliveryAction = new SendToTerminal(confirm, errors, kinds, terminals);
 */
export class SendToTerminal implements DeliveryAction {
    /**
     * @param confirm - Asks before several lines are sent.
     * @param errors - Shows the refusal.
     * @param kinds - Says which types can reach the terminal.
     * @param terminals - Gives the terminal; asked only once a send is certain.
     * @example
     * new SendToTerminal(confirm, errors, kinds, new VsTerminals(vscode.window));
     */
    constructor(
        private readonly confirm: ConfirmPrompt,
        private readonly errors: ErrorReporter,
        private readonly kinds: KindPresenter,
        private readonly terminals: Terminals,
    ) {}

    /** @inheritdoc */
    async deliver(result: RenderResult, target: DeliveryTarget): Promise<void> {
        // Fail closed: only an explicit `false` passes, whatever the reply holds.
        if (result.containsEscape !== false) {
            this.errors.report(new EngineRequestError({ code: 'render.contains_escape', params: {} }));
            return;
        }
        const { text } = result;
        const block = this.isBlock(target.type, text);
        if (block && !await this.confirmed(text)) { return; }
        const terminal = this.terminals.target();
        terminal.sendText(block ? `${BRACKETED_PASTE_START}${text}${BRACKETED_PASTE_END}` : text, false);
        terminal.show(true);
    }

    /**
     * The one predicate of the question and of the paste wrap, so they cannot disagree:
     * a line feed, in a type that can reach the terminal.
     *
     * @param type - The type of the note.
     * @param text - The rendered text.
     * @returns Whether the text is asked about and pasted as one block.
     * @example
     * this.isBlock('Command', 'a\nb'); // → true
     */
    private isBlock(type: ArtifactType, text: string): boolean {
        return text.includes('\n') && this.kinds.getEntry(type).contexts.includes('terminal');
    }

    /**
     * Asks, with the line count and a short preview of the text.
     *
     * @param text - The rendered text, untrusted; a modal shows it as plain text.
     * @returns `true` when the user pressed *Send*.
     * @example
     * await this.confirmed('echo hi\nls');
     */
    private confirmed(text: string): Promise<boolean> {
        const lines = text.split(/\r\n|[\r\n]/);
        const clamp = (line: string): string =>
            line.length > CONFIRM_PREVIEW_LINE_MAX ? `${line.slice(0, CONFIRM_PREVIEW_LINE_MAX)}…` : line;
        const preview = lines.slice(0, CONFIRM_PREVIEW_LINE_COUNT).map(clamp).join('\n')
            + (lines.length > CONFIRM_PREVIEW_LINE_COUNT ? '\n…' : '');
        const summary = vscode.l10n.t(
            '{0} lines will be pasted into the terminal as one block, without pressing Enter. If the receiving shell does not support bracketed paste, each line could run on its own.',
            lines.length,
        );
        return this.confirm.ask({
            message: vscode.l10n.t('Send multi-line content to the terminal?'),
            action: vscode.l10n.t('Send'),
            detail: `${summary}\n\n${preview}`,
        });
    }
}
