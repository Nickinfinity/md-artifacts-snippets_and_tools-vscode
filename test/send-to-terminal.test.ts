import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CLIENT_MESSAGES, ErrorPresenter, MessageCatalog, type ConfirmQuestion } from 'md-artifacts-client-lib-ts/vscode';
import type { RenderResult } from 'md-artifacts-client-lib-ts/features/rendering';
import { RecordingNotifier } from './fake-engine.js';
import { stripComments } from './read-path-guard.test.js';
import { SNIPPETS_MESSAGES } from '../src/app/snippets-messages.js';
import { SendToTerminal } from '../src/delivery/send-to-terminal.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { VsTerminals } from '../src/ports/terminals.js';
import { ARTIFACTS } from '../src/types/constants.js';
import type { ArtifactType } from '../src/types/parsed-artifact.types.js';

/**
 * T4.2 — `SendToTerminal`: output flagged `containsEscape` is never sent (D-11); several lines need a yes.
 * Sinks asserted: createTerminal, sendText, show, the question, the toasts.
 */

/** The recorded reply of the engine for a note that holds ESC. */
const ESCAPED: { output: string } = JSON.parse(fs.readFileSync(
    path.join(__dirname, '../../test/fixtures/engine/op-cases/artifact.render/ok_escape.json'), 'utf8')).expect;

const result = (text: string, containsEscape = false): RenderResult => ({ text, containsEscape, warnings: [] });

suite('SendToTerminal', () => {
    let toasts: string[], sent: unknown[][], shown: unknown[], questions: ConfirmQuestion[];
    let created: number, answer: boolean;
    let action: SendToTerminal;

    setup(() => {
        toasts = []; sent = []; shown = []; questions = []; created = 0; answer = true;
        const terminal = {
            sendText: (...args: unknown[]) => { sent.push(args); },
            show: (preserveFocus?: boolean) => { shown.push(preserveFocus); },
        } as unknown as vscode.Terminal;
        action = new SendToTerminal(
            { ask: q => { questions.push(q); return Promise.resolve(answer); } },
            new ErrorPresenter(new RecordingNotifier(toasts), new MessageCatalog([CLIENT_MESSAGES, SNIPPETS_MESSAGES]), 'install hint', () => undefined),
            new KindPresenter(ARTIFACTS),
            new VsTerminals({ activeTerminal: undefined, createTerminal: () => { created++; return terminal; } }),
        );
    });

    const deliver = (text: string, type: ArtifactType = 'Command', containsEscape = false): Promise<void> =>
        action.deliver(result(text, containsEscape), { type, editor: undefined });

    /** Nothing was asked, opened or sent, and one refusal was shown. */
    const assertRefused = (): void => {
        assert.deepStrictEqual(sent, []);
        assert.strictEqual(created, 0);
        assert.strictEqual(questions.length, 0);
        assert.deepStrictEqual(toasts, [vscode.l10n.t('Output contains terminal escape characters.')]);
    };

    test('🔒 containsEscape + terminal ⇒ nothing sent, no terminal, no confirm, one localised toast', async () => {
        await deliver(ESCAPED.output, 'Command', true);
        assertRefused();

        // Multi-line AIPrompt: the question would fire, so order is observable.
        toasts.length = 0;
        await deliver('a\n\x1b[31mb', 'AIPrompt', true);
        assertRefused();
    });

    test('🔒 containsEscape absent or non-boolean ⇒ refused (fail closed on an unguarded engine reply)', async () => {
        for (const bad of [undefined, true, 'false', 0, null]) {
            toasts.length = 0;
            // Test-only cast: the field can be anything on a broken reply.
            const r = { text: 'echo a\ntouch x', warnings: [], containsEscape: bad } as unknown as RenderResult;
            await action.deliver(r, { type: 'Command', editor: undefined });
            assertRefused();
        }
    });

    test('🔒 paired: containsEscape false ⇒ exactly one sendText', async () => {
        await deliver('ls');
        assert.deepStrictEqual(sent, [['ls', false]]);
        assert.strictEqual(created, 1);
        assert.deepStrictEqual(shown, [true]);
        assert.strictEqual(toasts.length, 0);
    });

    test('AIPrompt + terminal + multi-line: confirm true ⇒ bracketed paste; false ⇒ nothing', async () => {
        await deliver('a\nb', 'AIPrompt');
        assert.deepStrictEqual(sent, [['\x1b[200~a\nb\x1b[201~', false]]);
        sent.length = 0; created = 0; answer = false;
        await deliver('a\nb', 'AIPrompt');
        assert.deepStrictEqual(sent, []);
        assert.strictEqual(created, 0);
    });

    test('multi-line Command waits for Enter: confirm, then one bracketed paste', async () => {
        await deliver('echo 1\necho 2');
        assert.deepStrictEqual(sent, [['\x1b[200~echo 1\necho 2\x1b[201~', false]]);
        assert.strictEqual(questions.length, 1);
        sent.length = 0; answer = false;
        await deliver('echo 1\necho 2');
        assert.deepStrictEqual(sent, []);
    });

    test('the question names the line count and shows three lines of at most 200 characters', async () => {
        await deliver(`${'x'.repeat(201)}\r\nb\nc\nd`);
        const summary = vscode.l10n.t(
            '{0} lines will be pasted into the terminal as one block, without pressing Enter. If the receiving shell does not support bracketed paste, each line could run on its own.',
            4,
        );
        assert.deepStrictEqual(questions, [{
            message: vscode.l10n.t('Send multi-line content to the terminal?'),
            action: vscode.l10n.t('Send'),
            detail: `${summary}\n\n${'x'.repeat(200)}…\nb\nc\n…`,
        }]);
    });

    test('🔒 containsEscape on a multi-line Command: refused before the confirm', async () => {
        await deliver('a\n\x1b[31mb', 'Command', true);
        assertRefused();
    });

    test('🔒 CR / tab with containsEscape false: sent plain, zero confirms (the engine flag is the gate); LF still confirms + wraps', async () => {
        await deliver('echo a\rtouch x');
        await deliver('echo\ta');
        assert.strictEqual(questions.length, 0);
        assert.deepStrictEqual(sent, [['echo a\rtouch x', false], ['echo\ta', false]]);

        sent.length = 0;
        await deliver('a\nb');
        assert.strictEqual(questions.length, 1);
        assert.deepStrictEqual(sent, [['\x1b[200~a\nb\x1b[201~', false]]);
    });

    test('🔒 extension has no ESC scan of its own: only the two paste markers spell ESC', async () => {
        await deliver('a\x1b[31mb');
        assert.deepStrictEqual(sent, [['a\x1b[31mb', false]], 'the engine flag is the only gate');

        let src = stripComments(fs.readFileSync(path.join(__dirname, '../../src/delivery/send-to-terminal.ts'), 'utf8'));
        for (const marker of ["'\\x1b[200~'", "'\\x1b[201~'"]) {
            assert.strictEqual(src.split(marker).length, 2, `${marker} must stand once`);
            src = src.replace(marker, "''");
        }
        const scan = /\x1b|\\x1b|\\x9b|\\x[89][0-9a-f]|\\u001b|\\u009b|\\u\{0*(1b|9b)\}|\\c\[|fromCharCode|fromCodePoint|charCodeAt|codePointAt/i;
        assert.ok(!scan.test(src), 'send-to-terminal.ts spells an escape outside the paste markers');
    });
});
