import * as assert from 'node:assert';
import { PaneFocus, type FocusAfter } from '../src/shared/pane-focus.js';

suite('PaneFocus', () => {

    /** @returns The object, its view and the commands it ran. @example setup(true).ran; */
    function setup(visible: boolean, mainVisible = visible): { focus: PaneFocus; ran: string[] } {
        const ran: string[] = [];
        const focus = new PaneFocus({ run: async id => { ran.push(id); } });
        focus.track({ visible }, { visible: () => mainVisible });
        return { focus, ran };
    }

    test('the Variables tree takes the focus while it can be seen', async () => {
        const { focus, ran } = setup(true);
        assert.strictEqual(focus.available(), true);
        await focus.enter();
        assert.deepStrictEqual(ran, ['md-artifacts.variablesView.focus']);
    });

    test('another container in the side bar takes the focus itself', async () => {
        const { focus, ran } = setup(false);
        assert.strictEqual(focus.available(), false);
        await focus.enter();
        assert.deepStrictEqual(ran, ['workbench.action.focusSideBar']);
    });

    test('a section collapsed during the preview is no reason to widen, but opens for the restore', async () => {
        const { focus, ran } = setup(false, true);
        assert.strictEqual(focus.available(), false);
        await focus.enter();
        assert.deepStrictEqual(ran, ['md-artifacts.variablesView.focus']);
    });

    const after: [FocusAfter, string][] = [
        ['pane', 'md-artifacts.mainView.focus'],
        ['editor', 'workbench.action.focusActiveEditorGroup'],
        ['terminal', 'workbench.action.terminal.focus'],
    ];
    for (const [to, command] of after) {
        test(`the focus goes back to the ${to}, an open picker last`, async () => {
            const { focus, ran } = setup(true);
            await focus.leave(to);
            assert.deepStrictEqual(ran, [command, 'workbench.action.focusQuickOpen']);
        });
    }
});
