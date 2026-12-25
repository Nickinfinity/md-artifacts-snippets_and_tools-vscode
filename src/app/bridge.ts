import { EngineRequestError, type ConflictPrompt, type ErrorReporter, type GuardedWrite, type RequestPort, type SessionVault } from 'md-artifacts-client-lib-ts/core';
import type { ConfirmPrompt, ConfirmQuestion, MessageCatalog, VaultWatcher } from 'md-artifacts-client-lib-ts/vscode';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { EngineErrorData, EngineMethod, EngineParams, EngineResult, RenderWarning } from '../types/engine.types.js';

/**
 * Scaffolding (D-7): today's function names over the objects of `SnippetsApp`. Every wave takes
 * names out; H11.1 deletes the file. No new code may import it.
 */

/**
 * The objects of the app that the functions below stand on.
 *
 * Pattern: DTO
 *
 * @example
 * const parts: BridgeParts = { port, vault, watcher, catalog, errors, confirm, conflicts, writes };
 */
export interface BridgeParts {
	readonly port: RequestPort;
	readonly vault: SessionVault;
	readonly watcher: Pick<VaultWatcher, 'onChange'>;
	readonly catalog: Pick<MessageCatalog, 'error' | 'warning'>;
	readonly errors: ErrorReporter;
	readonly confirm: ConfirmPrompt;
	readonly conflicts: ConflictPrompt;
	readonly writes: GuardedWrite;
}

/** Engine write ops routed through `sendWrite`. `artifact.write_file` is absent: it owns its own exists loop. */
export type WriteMethod = 'artifact.create' | 'artifact.update' | 'artifact.patch' | 'artifact.delete'
	| 'vars.file.new' | 'vars.meta.tags' | 'vars.subset.add' | 'vars.subset.rename' | 'vars.subset.describe'
	| 'vars.subset.delete' | 'vars.var.add' | 'vars.var.rename' | 'vars.var.set' | 'vars.var.delete'
	| 'varsets.save';

/** What runs when the user picks Reload after a conflict. */
type WriteOptions = { readonly onReload?: () => unknown };

let connected: BridgeParts | undefined;

/**
 * Puts the functions of this module on the parts of an app. The last call wins.
 *
 * @param parts - The objects of the app.
 * @returns Disconnects these parts; does nothing once others took their place.
 * @example
 * this.own(connectBridge(parts));
 */
export function connectBridge(parts: BridgeParts): vscode.Disposable {
	connected = parts;
	return new vscode.Disposable(() => { if (connected === parts) { connected = undefined; } });
}

/**
 * The connected parts.
 *
 * @returns The parts.
 * @throws EngineRequestError `client.unavailable` when no app is connected.
 * @example
 * parts().vault.path;
 */
function parts(): BridgeParts {
	if (connected === undefined) { throw EngineRequestError.client('client.unavailable'); }
	return connected;
}

// ── Requests ────────────────────────────────────────────────────────────────

/**
 * The engine by op name, for the callers that have no gateway yet.
 *
 * @returns Sends one request; its replies are unchecked, as the types of `engine.types.ts` say.
 * @throws EngineRequestError `client.unavailable` when no app is connected.
 * @example
 * await getEngine().request('config.get', {});
 */
export function getEngine(): { request<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> } {
	const { port } = parts();
	return {
		request: <M extends EngineMethod>(method: M, params: EngineParams<M>) =>
			port.request(method, params) as Promise<EngineResult<M>>,
	};
}

/**
 * Sends a request; an engine error is shown, without waiting until the message is closed.
 *
 * @param method - Engine method.
 * @param params - Its params.
 * @returns The result, or `undefined` after an engine error.
 * @example
 * const cfg = await requestOrNotify('config.get', {});
 */
export async function requestOrNotify<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M> | undefined> {
	try {
		return await getEngine().request(method, params);
	} catch (e) {
		if (!(e instanceof EngineRequestError)) { throw e; }
		connected?.errors.report(e);
		return undefined;
	}
}

// ── Messages and questions ──────────────────────────────────────────────────

/**
 * Shows an engine error.
 *
 * @param e - The engine error.
 * @returns Resolves at once: the message can stay open.
 * @example
 * await notifyEngineError(e);
 */
export async function notifyEngineError(e: EngineRequestError): Promise<void> {
	parts().errors.report(e);
}

/**
 * The text of an engine error. Plain text: callers escape at their sink.
 *
 * @param err - Code with its params.
 * @returns One localised line.
 * @example
 * engineErrorMessage({ code: 'path.not_found', params: { path: 'a.md' } });
 */
export function engineErrorMessage(err: EngineErrorData): string {
	return parts().catalog.error(err);
}

/**
 * The text of a render warning.
 *
 * @param w - Code with its params.
 * @returns One localised line.
 * @example
 * engineWarningMessage({ code: 'render.unknown_var', params: { line: '3', name: 'VK-x' } });
 */
export function engineWarningMessage(w: RenderWarning): string {
	const { line, name, path: at } = w.params;
	return parts().catalog.warning({
		code: w.code,
		params: { line, ...(name === undefined ? {} : { name }), ...(at === undefined ? {} : { path: at }) },
	});
}

/**
 * Asks a modal question.
 *
 * @param question - Message, label of the confirming button, optional consequences.
 * @returns `true` only when the user pressed that button.
 * @example
 * if (await confirmModal({ message: 'Overwrite demo.md?', action: 'Overwrite' })) { … }
 */
export function confirmModal(question: ConfirmQuestion): Promise<boolean> {
	return parts().confirm.ask(question);
}

// ── Writes ──────────────────────────────────────────────────────────────────

/**
 * Answers a write that failed: a conflict asks whether to reload, any other engine error is shown.
 *
 * @param e - What the request threw.
 * @param opts - `onReload` runs when the user picks Reload.
 * @returns Resolves once the user answered or was told; rejects with `e` when the engine did not raise it.
 * @example
 * try { await getEngine().request('artifact.update', p); } catch (e) { await handleWriteError(e); }
 */
export async function handleWriteError(e: unknown, opts: WriteOptions = {}): Promise<void> {
	// Without `onReload` a reload that does nothing, so that a conflict still asks (D-23).
	await parts().writes.run(() => Promise.reject(e), opts.onReload ?? (() => undefined));
}

/**
 * Sends a vault write, never twice. `file.exists` on `artifact.create` asks, then updates the file
 * under the hash that the engine reported.
 *
 * @param method - A write op.
 * @param params - Its params.
 * @param opts - `onReload` runs when the user picks Reload after a conflict.
 * @returns The result, or `undefined` when nothing was written and the user knows.
 * @example
 * const r = await sendWrite('artifact.update', { path, expectedHash, model });
 */
export async function sendWrite<M extends WriteMethod>(method: M, params: EngineParams<M>, opts: WriteOptions = {}): Promise<EngineResult<M> | undefined> {
	try {
		return await getEngine().request(method, params);
	} catch (e) {
		const actual = method === 'artifact.create' && e instanceof EngineRequestError && e.data.code === 'file.exists' ? e.param('actual') : undefined;
		if (actual === undefined) { await handleWriteError(e, opts); return undefined; } // no hash to update against: never ask, never write
		const { path: file, model } = params as EngineParams<'artifact.create'>; // narrowing: M is 'artifact.create' here
		if (!await parts().conflicts.askOverwrite(path.posix.basename(file))) { return undefined; }
		return sendWrite('artifact.update', { path: file, expectedHash: actual, model }, opts) as Promise<EngineResult<M> | undefined>;
	}
}

// ── Session vault ───────────────────────────────────────────────────────────

/**
 * The vault of this window, without I/O.
 *
 * @returns Its absolute root, or `undefined` when none is selected or no app is connected.
 * @example
 * const root = getSessionVault();
 */
export function getSessionVault(): string | undefined {
	return connected?.vault.path;
}

/**
 * Changes the vault of this window; its watcher follows.
 *
 * @param vaultPath - Absolute root, or `undefined` for none.
 * @example
 * setSessionVault(chosen.path);
 */
export function setSessionVault(vaultPath: string | undefined): void {
	parts().vault.select(vaultPath);
}

/**
 * Subscribes to "something under the vault changed": file events or another vault.
 *
 * @param listener - Called 150 ms after the last change of a burst.
 * @returns Ends the subscription.
 * @example
 * context.subscriptions.push(onVaultChanged(() => cache.clear()));
 */
export function onVaultChanged(listener: () => void): vscode.Disposable {
	return parts().watcher.onChange(listener);
}
