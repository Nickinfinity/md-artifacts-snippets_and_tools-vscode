import * as assert from 'node:assert';
import { EngineRequestError, GuardedCreate, NoteRef, SessionVault } from 'md-artifacts-client-lib-ts/core';
import { RenderingFeature } from 'md-artifacts-client-lib-ts/features/rendering';
import { VariablesFeature } from 'md-artifacts-client-lib-ts/features/variables';
import { FakeEngineClient } from 'md-artifacts-client-lib-ts/testing';
import {
	CLIENT_MESSAGES, ErrorPresenter, MessageCatalog, ModalConflictPrompt,
	type ConfirmPrompt, type ConfirmQuestion, type Notifier,
} from 'md-artifacts-client-lib-ts/vscode';
import { VARIABLES_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/variables';
import * as vscode from 'vscode';
import {
	confirmModal, connectBridge, createNote, engineErrorMessage, engineWarningMessage, getEngine, getSessionVault, handleWriteError,
	notifyEngineError, onVaultChanged, requestOrNotify, sendWrite, setSessionVault, updateNote, type BridgeParts,
} from '../src/app/bridge.js';
import { SNIPPETS_MESSAGES } from '../src/app/snippets-messages.js';
import { kinds, variableMapper, varSets } from '../src/app/bridge.services.js';
import { ContextKeys } from '../src/kinds/context-keys.js';
import { NoteMapper } from '../src/notes/note-mapper.js';
import { VsCommandRunner } from '../src/ports/command-runner.js';
import { VaultPlaces } from '../src/shared/vault-places.js';
import type { ArtifactFormModel } from '../src/types/artifact-form.types.js';
import { VariablesStore } from '../src/variables/variables-store.js';
import { FakeArtifacts } from './fake-engine.js';

const model: ArtifactFormModel = {
	artifactType: 'Template', title: 'x', description: '', tags: [],
	blocks: [{ heading: '', description: '', language: '', code: 'y', vars: [] }],
};
const read = (path: string) => ({ ref: new NoteRef(path, '0') });
const isUnavailable = (e: unknown): boolean => e instanceof EngineRequestError && e.data.code === 'client.unavailable';

suite('bridge', () => {
	let engine: FakeEngineClient;
	let toasts: string[], questions: ConfirmQuestion[], answer: boolean, picked: Promise<string | undefined>;
	let handles: vscode.Disposable[];
	const count = (method: string): number => engine.received.filter(r => r.method === method).length;
	const refuse = (code: string, params: Record<string, string>): EngineRequestError => new EngineRequestError({ code, params });

	/** The parts of an app over one fake; what the app would show ends in the arrays above. */
	const parts = (port: BridgeParts['port'] = engine as unknown as BridgeParts['port']): BridgeParts => {
		const say = (message: string): Promise<string | undefined> => { toasts.push(message); return picked; };
		const notifier: Notifier = { error: say, warning: say, info: say };
		const confirm: ConfirmPrompt = { ask: async question => { questions.push(question); return answer; } };
		const catalog = new MessageCatalog([CLIENT_MESSAGES, VARIABLES_MESSAGES, SNIPPETS_MESSAGES]);
		const errors = new ErrorPresenter(notifier, catalog, 'install it', () => undefined);
		const conflicts = new ModalConflictPrompt(confirm);
		const vault = new SessionVault();
		const onChange = ((listener: () => void) => ({ dispose: vault.onChange(listener) })) as BridgeParts['watcher']['onChange'];
		const gateways = new FakeArtifacts(port), artifacts = gateways.gateway(), variables = new VariablesFeature().create(port);
		const places = new VaultPlaces(vault, { write: () => undefined });
		return {
			port, vault, watcher: { onChange }, catalog, errors, confirm, writes: new GuardedCreate(artifacts, conflicts, errors),
			artifacts, variables, rendering: new RenderingFeature().create(port), notes: new NoteMapper(places, variableMapper),
			store: new VariablesStore(variables, { onChange }, places, vault, varSets),
			contextKeys: new ContextKeys(gateways.types(), new VsCommandRunner(vscode.commands), kinds),
		};
	};
	const connect = (given = parts()): vscode.Disposable => {
		const handle = connectBridge(given);
		handles.push(handle);
		return handle;
	};

	setup(() => {
		engine = new FakeEngineClient();
		toasts = []; questions = []; answer = true; picked = Promise.resolve(undefined); handles = [];
		// The test host has activated the extension: a connect that is disposed leaves the bridge empty.
		connectBridge(parts()).dispose();
	});
	teardown(() => handles.forEach(handle => handle.dispose()));

	// ── Life of the connection ───────────────────────────────────────────────

	test('without a connection every engine call answers client.unavailable and there is no vault', () => {
		assert.throws(() => getEngine(), isUnavailable);
		assert.strictEqual(getSessionVault(), undefined);
		assert.throws(() => setSessionVault('/v'), isUnavailable);
		assert.throws(() => onVaultChanged(() => undefined), isUnavailable);
	});

	test('a second connect replaces the first; disposing the first changes nothing; disposing the second empties the bridge', async () => {
		const other = new FakeEngineClient().on('config.get', { source: 'flag', vault: '/second' });
		engine.on('config.get', { source: 'flag', vault: '/first' });
		const first = connect();
		assert.strictEqual((await getEngine().request('config.get', {})).vault, '/first');
		const second = connect(parts(other as unknown as BridgeParts['port']));
		assert.strictEqual((await getEngine().request('config.get', {})).vault, '/second');
		first.dispose();
		assert.strictEqual((await getEngine().request('config.get', {})).vault, '/second');
		second.dispose();
		assert.throws(() => getEngine(), isUnavailable);
	});

	test('the vault of the connection is read, set and watched', () => {
		connect();
		let changes = 0;
		const sub = onVaultChanged(() => { changes++; });
		setSessionVault('/v');
		assert.strictEqual(getSessionVault(), '/v');
		sub.dispose();
		setSessionVault(undefined);
		assert.strictEqual(getSessionVault(), undefined);
		assert.strictEqual(changes, 1);
	});

	// ── Requests and messages ────────────────────────────────────────────────

	test('requestOrNotify resolves undefined while the error toast is still open (activation never stalls)', async () => {
		picked = new Promise(() => { /* never dismissed */ });
		engine.on('config.get', refuse('client.timeout', {}));
		connect();
		const r = await Promise.race([requestOrNotify('config.get', {}), new Promise(res => setTimeout(() => res('STALLED'), 500))]);
		assert.strictEqual(r, undefined);
		assert.deepStrictEqual(toasts, ['The engine did not answer in time.']);
	});

	test('requestOrNotify gives the result, and rethrows what the engine did not raise', async () => {
		engine.on('config.get', { source: 'none' });
		connect();
		assert.deepStrictEqual(await requestOrNotify('config.get', {}), { source: 'none' });
		connect(parts({ request: () => Promise.reject(new TypeError('boom')) }));
		await assert.rejects(requestOrNotify('config.get', {}), TypeError);
		assert.deepStrictEqual(toasts, []);
	});

	test('texts come from the catalog, the own code included', async () => {
		connect();
		assert.strictEqual(engineErrorMessage({ code: 'vars.bad_title', params: {} }), 'Invalid title.');
		assert.strictEqual(engineWarningMessage({ code: 'x.y', params: { line: '1' } }), 'Engine warning: x.y');
		await notifyEngineError(refuse('render.contains_escape', {}));
		assert.deepStrictEqual(toasts, ['Output contains terminal escape characters.']);
	});

	test('confirmModal hands on exactly what it was asked, and its answer is the result', async () => {
		connect();
		const question = { message: 'Overwrite a.md?', action: 'Overwrite', detail: 'Gone for good.' };
		assert.strictEqual(await confirmModal(question), true);
		assert.deepStrictEqual(questions, [question]);
		answer = false;
		assert.strictEqual(await confirmModal({ message: 'Delete b.md?', action: 'Delete' }), false);
	});

	// ── Writes: each refusal asserts the requests the engine saw ─────────────

	test('conflict: modal, Reload runs onReload once, update sent once, result false', async () => {
		engine.on('artifact.update', refuse('file.conflict', { path: 'Templates/edit.md', expected: '0', actual: 'a6' }));
		connect();
		let reloads = 0;
		const r = await updateNote(read('Templates/edit.md'), model, { onReload: () => { reloads++; } });
		assert.strictEqual(r, false);
		assert.strictEqual(reloads, 1);
		assert.strictEqual(count('artifact.update'), 1);
		assert.deepStrictEqual(questions.map(q => q.message), ['"edit.md" changed on disk since it was opened.']);
	});

	test('conflict + Cancel: no reload', async () => {
		answer = false;
		engine.on('artifact.update', refuse('file.conflict', { path: 'a.md' }));
		connect();
		let reloads = 0;
		await updateNote(read('a.md'), model, { onReload: () => { reloads++; } });
		assert.strictEqual(reloads, 0);
		assert.strictEqual(count('artifact.update'), 1);
	});

	test('conflict without onReload still asks, from sendWrite and from handleWriteError', async () => {
		engine.on('artifact.delete', refuse('file.conflict', { path: 'a.md' }));
		connect();
		assert.strictEqual(await sendWrite('artifact.delete', { path: 'a.md', expectedHash: '0' }), undefined);
		await handleWriteError(refuse('file.conflict', { path: 'b.md' }));
		assert.deepStrictEqual(questions.map(q => q.message), ['"a.md" changed on disk since it was opened.', '"b.md" changed on disk since it was opened.']);
		assert.deepStrictEqual(toasts, []);
	});

	test('create exists: confirm re-sends update with actual hash and same model; decline sends none', async () => {
		const actual = 'a66d1d83245274487be8b44f84ec7473fe570749f520aec0dbe145e004ed483f';
		engine.on('artifact.create', refuse('file.exists', { path: 'Templates/edit.md', actual }));
		engine.on('artifact.update', { path: 'Templates/edit.md', hash: 'h' });
		connect();
		assert.strictEqual(await createNote('Templates/edit.md', model), true);
		const upd = engine.received.filter(r => r.method === 'artifact.update');
		assert.strictEqual(upd.length, 1);
		const sent = engine.received.find(r => r.method === 'artifact.create')?.params as { model: unknown };
		assert.deepStrictEqual(upd[0]?.params, { path: 'Templates/edit.md', expectedHash: actual, model: sent.model });
		assert.deepStrictEqual(questions, [{ message: 'Overwrite "edit.md"?', action: 'Overwrite' }]);

		answer = false;
		assert.strictEqual(await createNote('Templates/edit.md', model), false);
		assert.strictEqual(count('artifact.update'), 1);
	});

	test('create exists without actual: toast only, no modal, no update', async () => {
		engine.on('artifact.create', refuse('file.exists', { path: 'Templates/edit.md' }));
		connect();
		await createNote('Templates/edit.md', model);
		assert.strictEqual(questions.length, 0);
		assert.strictEqual(toasts.length, 1);
		assert.strictEqual(count('artifact.update'), 0);
	});

	test('exists on varsets.save: toast, zero follow-up requests', async () => {
		engine.on('varsets.save', refuse('file.exists', { path: 'Variables/a.md', actual: 'z' }));
		connect();
		await sendWrite('varsets.save', { title: 't' });
		assert.strictEqual(count('varsets.save'), 1);
		assert.strictEqual(count('artifact.update'), 0);
		assert.strictEqual(toasts.length, 1);
		assert.strictEqual(questions.length, 0);
	});

	test('other engine error: one toast with engineErrorMessage text', async () => {
		const data = { code: 'vars.var_not_found', params: { name: 'VK-x' } };
		engine.on('vars.var.rename', new EngineRequestError(data));
		connect();
		await sendWrite('vars.var.rename', { path: 'Variables/a.md', expectedHash: 'h', name: 'VK-x', newName: 'VK-y' });
		assert.deepStrictEqual(toasts, [engineErrorMessage(data)]);
		assert.strictEqual(toasts[0], 'Variable not found: VK-x');
		assert.strictEqual(questions.length, 0);
	});

	test('non-engine throw rejects, no toast, no modal', async () => {
		connect();
		await assert.rejects(handleWriteError(new TypeError('boom')), TypeError);
		assert.strictEqual(toasts.length + questions.length, 0);
	});
});
