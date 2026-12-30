import * as assert from 'node:assert';
import * as vscode from 'vscode';
import type { WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';
import { PreviewWidth } from '../src/preview/preview-width.js';
import { SettingsStore } from '../src/settings/settings-store.js';
import { PaneLayout } from '../src/shared/pane-layout.js';
import { PANE_WIDTH_COMMANDS, PaneWidthController } from '../src/shared/pane-width-controller.js';

/**
 * A `PreviewWidth` over the real controller and settings store, with what it
 * posts, runs and writes recorded.
 *
 * Pattern: Object Mother
 *
 * @example
 * const fx = new WidthFixture();
 */
class WidthFixture {
    readonly posted: WebviewMessage[] = [];
    readonly ran: string[] = [];
    readonly writes: unknown[][] = [];
    /** Answers each `measurePane` at once when set. */
    answer: (() => Record<string, unknown>) | undefined;
    readonly width: PreviewWidth;

    constructor() {
        const stored = new Map<string, unknown>();
        const layout = new PaneLayout();
        const settings = new SettingsStore(layout, {
            getConfiguration: () => ({
                get: (key: string, fallback?: unknown) => stored.get(key) ?? fallback,
                update: (key: string, value: unknown, target: unknown) => {
                    stored.set(key, value);
                    this.writes.push([key, value, target]);
                    return Promise.resolve();
                },
            }) as unknown as vscode.WorkspaceConfiguration,
        });
        const commands = { run: (id: string) => { this.ran.push(id); return Promise.resolve(); } };
        this.width = new PreviewWidth(
            msg => {
                this.posted.push(msg);
                if (msg.command === 'measurePane' && this.answer) { this.width.resolveMeasure(this.answer()); }
            },
            settings,
            layout,
            measure => new PaneWidthController(commands, { available: () => true, enter: async () => { /* not here */ }, leave: async () => { /* not here */ } }, layout, settings.previewWidthSteps(), measure),
        );
    }

    /** @returns Resolves once pending continuations have run. @example await fx.turn(); */
    turn(): Promise<void> { return new Promise(resolve => setImmediate(resolve)); }
}

suite('PreviewWidth', () => {

    /** A wide enough pane: the loop ends on it without a step. */
    const WIDE = { paneWidth: 900, availWidth: 1200 };

    test('hostile: a measure that is not finite changes nothing', async () => {
        const fx = new WidthFixture();
        const done = fx.width.widen();
        fx.width.resolveMeasure({ paneWidth: Number.NaN, availWidth: Number.NaN });
        fx.width.resolveMeasure({ paneWidth: 200, availWidth: Number.POSITIVE_INFINITY });
        await fx.turn();
        assert.deepStrictEqual(fx.ran, []);
        fx.width.resolveMeasure(WIDE);
        await done;
        assert.deepStrictEqual(fx.ran, []);
    });

    test('hostile: a measure given as text changes nothing', async () => {
        const fx = new WidthFixture();
        const done = fx.width.widen();
        fx.width.resolveMeasure({ paneWidth: '300', availWidth: 1200 });
        await fx.turn();
        assert.deepStrictEqual(fx.ran, []);
        fx.width.resolveMeasure(WIDE);
        await done;
        assert.deepStrictEqual(fx.ran, []);
    });

    test('a reply after the time limit does nothing', async () => {
        const fx = new WidthFixture();
        await fx.width.widen();
        fx.width.resolveMeasure({ paneWidth: 200, availWidth: 1200 });
        await fx.turn();
        assert.deepStrictEqual(fx.posted, [{ command: 'measurePane' }]);
        assert.deepStrictEqual(fx.ran, []);
    });

    test('restore narrows by the steps that widen ran', async () => {
        const fx = new WidthFixture();
        const grown = (): number => fx.ran.filter(id => id === PANE_WIDTH_COMMANDS.widen).length;
        fx.answer = () => ({ paneWidth: 200 + 100 * grown(), availWidth: 1200 });
        await fx.width.widen();
        await fx.width.restore();
        const { widen, narrow } = PANE_WIDTH_COMMANDS;
        assert.deepStrictEqual(fx.ran, [widen, widen, narrow, narrow]);
    });

    test('a dragged height is stored globally and echoed as CSS', async () => {
        const fx = new WidthFixture();
        fx.width.postVarsHeight();
        await fx.width.handleVarsHeightChanged({ fraction: 0.4 });
        assert.deepStrictEqual(fx.writes,
            [['mainPane.variablesHeightFraction', 0.4, vscode.ConfigurationTarget.Global]]);
        assert.deepStrictEqual(fx.posted, [
            { command: 'setVarsHeight', value: '16.666666666666664vh' },
            { command: 'setVarsHeight', value: '40vh' },
        ]);
    });
});
