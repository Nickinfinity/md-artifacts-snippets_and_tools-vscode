import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { SendToTerminal } from '../src/delivery/send-to-terminal.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import type { ArtifactType } from '../src/types/parsed-artifact.types.js';
import { ARTIFACTS } from '../src/types/constants.js';
import { artifactTerminalCommandId } from '../src/commands/insert.command.js';

const kinds = new KindPresenter(ARTIFACTS);

/** Runs `SendToTerminal` on a text the engine passed: what it asked, and what it sent. */
async function send(type: ArtifactType, text: string): Promise<{ asked: boolean; sent: string }> {
    let asked = false, sent = '';
    const action = new SendToTerminal(
        { ask: () => { asked = true; return Promise.resolve(true); } },
        { report: error => assert.fail(error.message) },
        kinds,
        { target: () => ({ sendText: (t: string) => { sent += t; }, show: () => undefined }), hasActive: () => true },
    );
    await action.deliver({ text, warnings: [], containsEscape: false }, { type, editor: undefined });
    return { asked, sent };
}

const asks = async (type: ArtifactType, text: string): Promise<boolean> => (await send(type, text)).asked;
const sends = async (type: ArtifactType, text: string): Promise<string> => (await send(type, text)).sent;

/**
 * T3 — pure resolver that decides which surface the text goes to.
 * `vscode`-free by design: the invocation surface (which menu the command
 * fired from) is an explicit argument, correct by construction — no live
 * `vscode.window` focus reads, which VS Code has no predicate for anyway.
 * The preview supplies the real invocation surface at the edge, captured
 * statically by `registerInsertCommands` (`insert.command.ts`).
 *
 * D6's three-row table, verbatim:
 *  - contexts === ['terminal']            → terminal, regardless of invocation surface
 *  - contexts contains editor AND terminal → the invocation surface, verbatim
 *  - anything else, including ['all']      → editor, never terminal
 */
suite('resolveInsertTarget (T3)', () => {

    test('Command (contexts: [terminal]) always resolves to terminal, regardless of invocation surface', () => {
        assert.strictEqual(kinds.insertTarget('Command', 'editor'), 'terminal');
        assert.strictEqual(kinds.insertTarget('Command', 'terminal'), 'terminal');
    });

    test('Snippet (contexts: [editor]) resolves to editor, regardless of invocation surface', () => {
        assert.strictEqual(kinds.insertTarget('Snippet', 'editor'), 'editor');
        // Snippet never gets a terminal-surface command registered, but the row
        // itself must ignore invocationSurface even if it somehow received one.
        assert.strictEqual(kinds.insertTarget('Snippet', 'terminal'), 'editor');
    });

    // Regression guard: contexts: ['all'] must land on the editor row, never the
    // terminal row — routing Variables to the terminal is a regression, not a feature.
    test('Variables (contexts: [all]) resolves to editor, never terminal — even invoked from the terminal surface', () => {
        assert.strictEqual(kinds.insertTarget('Variables', 'editor'), 'editor');
        assert.strictEqual(kinds.insertTarget('Variables', 'terminal'), 'editor');
    });

    // AIPrompt is the first type declaring both editor and terminal — the only
    // row resolved from the injected invocation surface.
    suite('AIPrompt (contexts: [editor, terminal]) resolves from the invocation surface', () => {
        test('invoked from the terminal surface → terminal', () => {
            assert.strictEqual(kinds.insertTarget('AIPrompt', 'terminal'), 'terminal');
        });

        test('invoked from the editor surface → editor', () => {
            assert.strictEqual(kinds.insertTarget('AIPrompt', 'editor'), 'editor');
        });
    });
});

/**
 * `terminal.sendText` executes every internal newline as if typed — a hazard
 * for any type that reaches the terminal (`Command`, `AIPrompt`): untrusted
 * vault content that can carry a fenced `bash` block or a hostile control
 * character. Nothing may run before the user presses Enter (W-UI T-UI.6).
 * `SendToTerminal` asks before such a send; the modal itself is extension-host UI
 * and is not unit-tested — when it asks is the thing that can silently rot.
 */
suite('needsTerminalConfirmation (T3 — terminal-send confirmation)', () => {

    test('multi-line content on a both-context type (AIPrompt) → true', async () => {
        assert.strictEqual(await asks('AIPrompt', 'line one\nline two'), true);
    });

    test('single-line content on a both-context type (AIPrompt) → false', async () => {
        assert.strictEqual(await asks('AIPrompt', 'single line'), false);
    });

    // W-UI T-UI.6: a Command no longer runs line by line before Enter.
    test('multi-line content on a terminal-only type (Command) → true', async () => {
        assert.strictEqual(await asks('Command', 'line one\nline two'), true);
    });

    test('single-line Command → false (already waits for Enter)', async () => {
        assert.strictEqual(await asks('Command', 'ls -la'), false);
    });

    // The engine's `containsEscape` refuses ESC and C1 earlier; a bare CR, DEL or Ctrl-O is no longer this predicate's to catch.
    test('🔒 LF → true; CR, DEL, Ctrl-O, tab → false ("refused earlier by the engine")', async () => {
        assert.strictEqual(await asks('Command', 'echo a\ntouch x'), true);
        assert.strictEqual(await asks('Command', 'echo a\rtouch x'), false);
        assert.strictEqual(await asks('Command', 'echo a\x7f'), false);
        assert.strictEqual(await asks('Command', 'echo a\x0f'), false);
        assert.strictEqual(await asks('Command', 'echo\ta'), false);
    });

    test('multi-line content on an editor-only type (Snippet) → false (never reaches the terminal anyway)', async () => {
        assert.strictEqual(await asks('Snippet', 'line one\nline two'), false);
    });
});

/**
 * `package-menus.test.ts` pins the manifest's `.terminal` command + menu
 * entries, but a static pin cannot catch `registerInsertCommands` failing to
 * actually register the handler — a deleted `if` block would leave the menu
 * entry firing "command not found" with the manifest suite fully green.
 * This is the extension-host counterpart: it asserts the id is really live.
 */
suite('registerInsertCommands — .terminal registration (T3)', () => {
    test('every both-context artifact has its .terminal command registered', async function () {
        const ext = vscode.extensions.all.find(e => e.packageJSON?.name === 'md-artifacts-snippets-and-tools-vscode');
        await ext?.activate();

        const registered   = await vscode.commands.getCommands(true);
        const bothContext  = ARTIFACTS.filter(a => a.contexts.includes('editor') && a.contexts.includes('terminal'));
        assert.ok(bothContext.length > 0, 'expected at least one both-context artifact (AIPrompt) to exercise this guard');

        for (const a of bothContext) {
            const terminalId = artifactTerminalCommandId(a.dir);
            assert.ok(
                registered.includes(terminalId),
                `${terminalId} is not registered — registerInsertCommands must register a .terminal id for both-context artifacts`,
            );
        }
    });
});

/**
 * A prompt sent to the terminal must arrive as **one block of text**, the way
 * Shift+Enter behaves in a CLI agent's input — not as keystrokes that submit
 * themselves at every newline.
 *
 * `sendText(content, false)` only suppresses the *trailing* newline, so the
 * payload is wrapped in bracketed-paste markers instead. Since W-UI T-UI.6 a
 * multi-line `Command` is wrapped too: nothing executes before Enter.
 */
suite('wrapForTerminal — multi-line prompts paste as one block', () => {

    const START = '\x1b[200~';
    const END = '\x1b[201~';

    test('a multi-line AIPrompt is wrapped in bracketed-paste markers', async () => {
        assert.strictEqual(await sends('AIPrompt', 'line one\nline two'), `${START}line one\nline two${END}`);
    });

    test('the payload survives byte-identically between the markers', async () => {
        const payload = 'Review the repo.\n\n```bash\nnpm test\n```\n\nReport findings.';
        const wrapped = await sends('AIPrompt', payload);
        assert.strictEqual(wrapped.slice(START.length, -END.length), payload);
    });

    test('a single-line AIPrompt is left alone — nothing to protect', async () => {
        assert.strictEqual(await sends('AIPrompt', 'just one line'), 'just one line');
    });

    test('a multi-line Command is wrapped (W-UI T-UI.6: waits for Enter)', async () => {
        assert.strictEqual(await sends('Command', 'echo one\necho two'), `${START}echo one\necho two${END}`);
    });

    test('a single-line Command is left alone', async () => {
        assert.strictEqual(await sends('Command', 'ls'), 'ls');
    });

    test('🔒 an LF Command is wrapped; CR-only and tab-only are not (refused earlier by the engine)', async () => {
        assert.strictEqual(await sends('Command', 'echo a\ntouch x'), `${START}echo a\ntouch x${END}`);
        assert.strictEqual(await sends('Command', 'echo a\rtouch x'), 'echo a\rtouch x');
        assert.strictEqual(await sends('Command', 'echo\ta'), 'echo\ta');
    });

    test('a multi-line Snippet is NOT wrapped', async () => {
        assert.strictEqual(await sends('Snippet', 'a\nb'), 'a\nb');
    });

    test('no stray newline is appended — Enter stays the user\'s to press', async () => {
        assert.ok(!(await sends('AIPrompt', 'a\nb')).endsWith('\n'));
    });
});
