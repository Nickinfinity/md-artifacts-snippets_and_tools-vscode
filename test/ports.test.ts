import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { VsChoicePrompt } from '../src/ports/choice-prompt.js';
import { VsClipboard } from '../src/ports/clipboard.js';
import { VsCommandRunner } from '../src/ports/command-runner.js';
import { VsInputPrompt } from '../src/ports/input-prompt.js';
import { VsTerminals } from '../src/ports/terminals.js';

suite('Ports over VS Code (T2.3)', () => {
    test('VsInputPrompt hands on title, value, placeholder and validator', async () => {
        const seen: vscode.InputBoxOptions[] = [];
        const input = new VsInputPrompt({
            showInputBox: async options => { seen.push(options ?? {}); return 'typed'; },
        });

        const answer = await input.ask({
            title: 't', prompt: 'p', value: 'v', placeHolder: 'h', ignoreFocusOut: true,
            validate: text => text === 'bad' ? 'no' : text === '' ? undefined : { info: `Saved as ${text}` },
        });

        assert.strictEqual(answer, 'typed');
        const { validateInput, ...rest } = seen[0];
        assert.deepStrictEqual(rest, { title: 't', prompt: 'p', value: 'v', placeHolder: 'h', ignoreFocusOut: true });
        assert.strictEqual(validateInput?.('bad'), 'no');
        assert.strictEqual(validateInput?.(''), undefined);
        assert.deepStrictEqual(validateInput?.('a'),
            { message: 'Saved as a', severity: vscode.InputBoxValidationSeverity.Info });
    });

    test('VsInputPrompt adds no option that the question lacks', async () => {
        let seen: vscode.InputBoxOptions | undefined;
        await new VsInputPrompt({ showInputBox: async o => { seen = o; return undefined; } }).ask({ prompt: 'p' });
        assert.deepStrictEqual(seen, { prompt: 'p' });
    });

    test('VsInputPrompt keeps an empty text and a dismissal apart', async () => {
        const answers = async (given: string | undefined) =>
            new VsInputPrompt({ showInputBox: async () => given }).ask({});
        assert.strictEqual(await answers(''), '');
        assert.strictEqual(await answers(undefined), undefined);
    });

    test('VsChoicePrompt hands on items and question and answers the caller\'s own item', async () => {
        const items = [{ label: 'a', relPath: 'x' }, { label: 'b', relPath: 'y' }];
        const seen: unknown[] = [];
        const showQuickPick = (async (shown: unknown, options: unknown) => {
            seen.push(shown, options);
            return items[1];
        }) as unknown as typeof vscode.window.showQuickPick;

        const picked = await new VsChoicePrompt({ showQuickPick }).ask(items, { title: 't', ignoreFocusOut: true });

        assert.strictEqual(picked, items[1]);
        assert.deepStrictEqual(seen, [items, { title: 't', ignoreFocusOut: true }]);
    });

    test('VsClipboard reads and writes', async () => {
        let text = 'old';
        const clipboard = new VsClipboard({
            clipboard: { readText: async () => text, writeText: async t => { text = t; } },
        });
        assert.strictEqual(await clipboard.read(), 'old');
        await clipboard.write('new');
        assert.strictEqual(await clipboard.read(), 'new');
    });

    test('VsTerminals gives the active terminal, else creates one, and looking creates none', () => {
        const created: unknown[] = [];
        const made = { name: 'made' } as vscode.Terminal;
        const window: { activeTerminal: vscode.Terminal | undefined; createTerminal: typeof vscode.window.createTerminal } = {
            activeTerminal: undefined,
            createTerminal: (name?: unknown) => { created.push(name); return made; },
        };
        const terminals = new VsTerminals(window);

        assert.strictEqual(terminals.hasActive(), false);
        assert.deepStrictEqual(created, []);
        assert.strictEqual(terminals.target(), made);
        assert.deepStrictEqual(created, ['MD Artifacts']);

        const active = { name: 'active' } as vscode.Terminal;
        window.activeTerminal = active;
        assert.strictEqual(terminals.hasActive(), true);
        assert.strictEqual(terminals.target(), active);
        assert.strictEqual(created.length, 1);
    });

    test('VsCommandRunner hands on id and arguments and answers the result', async () => {
        const seen: unknown[][] = [];
        const executeCommand = (async (...call: unknown[]) => { seen.push(call); return 7; }) as
            unknown as typeof vscode.commands.executeCommand;

        assert.strictEqual(await new VsCommandRunner({ executeCommand }).run('setContext', 'k', true), 7);
        assert.deepStrictEqual(seen, [['setContext', 'k', true]]);
    });
});
