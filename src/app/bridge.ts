import {
	EngineRequestError, type ArtifactGateway, type ErrorReporter, type GuardedCreate, type RequestPort, type SessionVault,
} from 'md-artifacts-client-lib-ts/core';
import type { DraftSource, RenderGateway } from 'md-artifacts-client-lib-ts/features/rendering';
import type { VariablesGateway } from 'md-artifacts-client-lib-ts/features/variables';
import type { ConfirmPrompt, ConfirmQuestion, MessageCatalog, VaultWatcher } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { CreateFile } from '../delivery/create-file.js';
import type { DeliveryAction } from '../delivery/delivery-action.js';
import type { DeliveryFlow } from '../delivery/delivery-flow.js';
import type { ContextKeys } from '../kinds/context-keys.js';
import type { NoteMapper } from '../notes/note-mapper.js';
import type { ArtifactFormModel } from '../types/artifact-form.types.js';
import type { EngineErrorData, EngineMethod, EngineParams, EngineResult } from '../types/engine.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { ApplyResult, VarSetRef } from '../types/varset.types.js';
import type { VariablesStore } from '../variables/variables-store.js';
import { forms } from './bridge.services.js';

/**
 * Scaffolding (D-7): today's function names over the objects of `SnippetsApp`. Every wave takes
 * names out; H11.1 deletes the file. No new code may import it.
 */

/**
 * What can happen to the note of a preview.
 *
 * Pattern: DTO
 *
 * @example
 * const { flow, copy } = getDelivery();
 */
export interface DeliveryParts {
	readonly flow: Pick<DeliveryFlow, 'run'>;
	readonly insert: DeliveryAction;
	readonly terminal: DeliveryAction;
	readonly copy: DeliveryAction;
	readonly createFile: Pick<CreateFile, 'run'>;
}

/**
 * The objects of the app that the functions below stand on.
 *
 * Pattern: DTO
 *
 * @example
 * const parts: BridgeParts = { port, vault, watcher, catalog, errors, confirm, writes, artifacts, variables, rendering, notes, store, contextKeys, delivery };
 */
export interface BridgeParts {
	readonly port: RequestPort;
	readonly vault: SessionVault;
	readonly watcher: Pick<VaultWatcher, 'onChange'>;
	readonly catalog: Pick<MessageCatalog, 'error'>;
	readonly errors: ErrorReporter;
	readonly confirm: ConfirmPrompt;
	readonly writes: GuardedCreate;
	readonly artifacts: ArtifactGateway;
	readonly variables: VariablesGateway;
	readonly rendering: RenderGateway;
	readonly notes: NoteMapper;
	readonly store: VariablesStore;
	readonly contextKeys: ContextKeys;
	readonly delivery: DeliveryParts;
}

/** A note as read: every write takes its `ref`, and a save hands its `layout` back. */
export type ReadNote = ReturnType<NoteMapper['toParsed']>;

/**
 * Engine write ops routed through `sendWrite`. A whole note goes through `createNote` and
 * `updateNote`; `artifact.write_file` owns its own exists loop.
 */
export type WriteMethod = 'artifact.patch' | 'artifact.delete'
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
export function requestOrNotify<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M> | undefined> {
	return orNotify(() => getEngine().request(method, params));
}

/**
 * Awaits a call to the engine; an engine error is shown, without waiting until the message is closed.
 *
 * @param send - Makes the call.
 * @returns Its result, or `undefined` after an engine error.
 * @example
 * return orNotify(() => readNote(path));
 */
async function orNotify<T>(send: () => Promise<T>): Promise<T | undefined> {
	try {
		return await send();
	} catch (e) {
		if (!(e instanceof EngineRequestError)) { throw e; }
		connected?.errors.report(e);
		return undefined;
	}
}

// ── Messages and questions ──────────────────────────────────────────────────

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
 * Sends a vault write, never twice.
 *
 * @param method - A write op.
 * @param params - Its params.
 * @param opts - `onReload` runs when the user picks Reload after a conflict.
 * @returns The result, or `undefined` when nothing was written and the user knows.
 * @example
 * const r = await sendWrite('artifact.delete', { path, expectedHash });
 */
export async function sendWrite<M extends WriteMethod>(method: M, params: EngineParams<M>, opts: WriteOptions = {}): Promise<EngineResult<M> | undefined> {
	try {
		return await getEngine().request(method, params);
	} catch (e) {
		await handleWriteError(e, opts);
		return undefined;
	}
}

// ── Delivery ────────────────────────────────────────────────────────────────

/**
 * What Insert, Copy and Create File use.
 *
 * @returns The parts of the app.
 * @throws EngineRequestError `client.unavailable` when no app is connected.
 * @example
 * const { flow, copy } = getDelivery();
 */
export function getDelivery(): DeliveryParts {
	return parts().delivery;
}

// ── Notes and variable sets ─────────────────────────────────────────────────

/**
 * Reads one note.
 *
 * @param path - Vault-relative path.
 * @returns The parsed file with its `ref` and `layout`.
 * @throws EngineRequestError when the engine refuses the read or its reply names a place outside the vault.
 * @example
 * const parsed = await readNote('Snippets/a.md');
 */
export async function readNote(path: string): Promise<ReadNote> {
	const { artifacts, notes } = parts();
	return notes.toParsed(await artifacts.read(path));
}

/**
 * Reads one note; an engine error is shown.
 *
 * @param path - Vault-relative path.
 * @returns The parsed file, or `undefined` after an engine error.
 * @example
 * const parsed = await readNoteOrNotify('Snippets/a.md');
 */
export function readNoteOrNotify(path: string): Promise<ReadNote | undefined> {
	return orNotify(() => readNote(path));
}

/**
 * Writes a new note. A file in the way asks, then is updated under the hash that the engine reported.
 *
 * @param path - Vault-relative path.
 * @param form - The form's model.
 * @returns `true` when a file was written; otherwise the user knows why not.
 * @example
 * await createNote('Snippets/a.md', model);
 */
export async function createNote(path: string, form: ArtifactFormModel): Promise<boolean> {
	return (await parts().writes.create(path, forms.toDraft(form), () => undefined)).written;
}

/**
 * Saves a read note under the hash of that read.
 *
 * @param read - The read being saved over.
 * @param form - The form's model.
 * @param opts - `onReload` runs when the user picks Reload after a conflict.
 * @returns `true` when the file was written; otherwise the user knows why not.
 * @example
 * await updateNote(read, model, { onReload });
 */
export async function updateNote(read: Pick<ReadNote, 'ref'> & Pick<ParsedArtifactFile, 'layout'>, form: ArtifactFormModel, opts: WriteOptions = {}): Promise<boolean> {
	const { artifacts, writes } = parts();
	// Without `onReload` a reload that does nothing, so that a conflict still asks (D-23).
	return (await writes.run(() => artifacts.update(read.ref, forms.toDraft(form, read)), opts.onReload ?? (() => undefined))).written;
}

/**
 * The create form's first values for captured text; an engine error is shown.
 *
 * @param source - The text and where it comes from.
 * @returns The values, or `undefined` after an engine error.
 * @example
 * const prefill = await prefillNote({ from: 'selection', type: 'Snippet', text });
 */
export async function prefillNote(source: DraftSource): Promise<Partial<ArtifactFormModel> | undefined> {
	const draft = await orNotify(() => parts().rendering.draftFrom(source));
	return draft && forms.fromDraft(draft);
}

/**
 * Applies a variable set to the values of a preview; an engine error is shown. Changes and values
 * that are no text are left out (VSX-268), and an old value that is none shows as the empty text.
 *
 * @param set - The set.
 * @param typed - The values of the preview.
 * @returns What changes, or `undefined` after an engine error.
 * @example
 * const result = await applySet({ label: 'Dev', path: 'Variables/a.md' }, values);
 */
export async function applySet({ path, subset }: VarSetRef, typed: Record<string, string>): Promise<ApplyResult | undefined> {
	const applied = await orNotify(() => parts().variables.apply(path, subset, typed));
	return applied && {
		changes: applied.changes.flatMap(({ name, action, before, after }) =>
			typeof after === 'string' ? [{ name, action, newValue: after, oldValue: typeof before === 'string' ? before : '' }] : []),
		values: Object.fromEntries(Object.entries(applied.values).filter((e): e is [string, string] => typeof e[1] === 'string')),
	};
}

/**
 * The listing of the Variables files.
 *
 * @returns The one store of the app.
 * @throws EngineRequestError `client.unavailable` when no app is connected.
 * @example
 * getVariablesStore().invalidate();
 */
export function getVariablesStore(): VariablesStore {
	return parts().store;
}

/**
 * Sets the context keys of the menus from the vault of now.
 *
 * @returns Resolves once every key is set.
 * @example
 * await refreshVaultContext();
 */
export function refreshVaultContext(): Promise<void> {
	return parts().contextKeys.refresh();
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
 * The vault of this window as a place on disk.
 *
 * @returns Its root, or `undefined` when none is selected.
 * @example
 * const root = getVaultRootUri();
 */
export function getVaultRootUri(): vscode.Uri | undefined {
	const root = getSessionVault();
	return root ? vscode.Uri.file(root) : undefined;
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
