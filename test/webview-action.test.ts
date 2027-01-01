import * as assert from 'node:assert';
import { MessageRouter, type WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';
import { WebviewAction } from '../src/shared/webview-action.js';

/** A message with a text in `name`. */
interface Named extends WebviewMessage { readonly name: string }

suite('WebviewAction', () => {

	/** @returns A router over one guarded and one free action, and what ran. @example setup().router; */
	function setup(): { router: MessageRouter; ran: string[] } {
		const ran: string[] = [];
		const named = new WebviewAction<Named>('named', m => { ran.push(m.name); }, (m): m is Named => typeof m['name'] === 'string');
		const free = new WebviewAction('free', () => { ran.push('free'); });
		return { router: new MessageRouter([named, free], { report: () => { /* no engine here */ } }, { write: () => { /* not read */ } }), ran };
	}

	test('a message that its guard refuses runs nothing', async () => {
		const { router, ran } = setup();
		for (const name of [undefined, 1, {}, ['a']]) { await router.route({ command: 'named', name }); }
		assert.deepStrictEqual(ran, []);
	});

	test('an accepted message runs, and without a guard every message of its name does', async () => {
		const { router, ran } = setup();
		await router.route({ command: 'named', name: 'a' });
		await router.route({ command: 'free', anything: 1 });
		assert.deepStrictEqual(ran, ['a', 'free']);
	});
});
