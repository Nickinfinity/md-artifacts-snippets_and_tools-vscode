/**
 * In-process stand-in for the engine behind the bridge. Also loads the engine's op-case fixtures.
 */
import { EngineRequestError, GuardedWrite, SessionVault, type RequestPort } from 'md-artifacts-client-lib-ts/core';
import { FakeEngineClient } from 'md-artifacts-client-lib-ts/testing';
import {
    CLIENT_MESSAGES, ErrorPresenter, MessageCatalog, ModalConflictPrompt, VaultWatcher, VsConfirmPrompt,
    type ConfirmPrompt, type Notifier,
} from 'md-artifacts-client-lib-ts/vscode';
import { INDEXES_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/indexes';
import { RENDERING_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/rendering';
import { VARIABLES_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/variables';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { connectBridge } from '../src/app/bridge.js';
import { SNIPPETS_MESSAGES } from '../src/app/snippets-messages.js';
import type { EngineErrorData } from '../src/types/engine.types.js';

const FIXTURES = path.join(__dirname, '../../test/fixtures/engine');

/** One fake reply: a result or an engine error. */
export type Reply = { result: unknown } | { error: EngineErrorData };

/**
 * Answers one request: a result or an engine error, now or later.
 * A Promise lets a test hold a reply back; replies still leave in request order.
 *
 * @param params - The request's params, untouched.
 * @returns `{ result }` or `{ error }`, or a Promise of one.
 * @example
 * const h: FakeHandler = () => ({ result: { ok: true } });
 * const slow: FakeHandler = async () => { await gate; return { result: 'late' }; };
 */
export type FakeHandler = (params: unknown) => Reply | Promise<Reply>;

/**
 * Keeps every message instead of showing it; the user picks no action.
 *
 * Pattern: Adapter (test double)
 *
 * @example
 * const toasts: string[] = [];
 * fake.connect({ notifier: new RecordingNotifier(toasts) });
 */
export class RecordingNotifier implements Notifier {
    /**
     * @param messages - Gets every message, of all three kinds.
     * @example
     * new RecordingNotifier();
     */
    constructor(readonly messages: string[] = []) {}

    /** @inheritdoc */
    readonly error = (message: string): Promise<undefined> => { this.messages.push(message); return Promise.resolve(undefined); };
    /** @inheritdoc */
    readonly warning = this.error;
    /** @inheritdoc */
    readonly info = this.error;
}

/**
 * `FakeEngineClient` with replies that depend on the params, and with the order of the wire: a
 * request is recorded when it arrives, replies leave in request order, and a handler that throws
 * answers `op.internal`.
 *
 * Pattern: Decorator (test double)
 *
 * @example
 * const fake = new FakeEngine().on('artifact.read', p => ({ result: files.get(p) }));
 * const handle = fake.connect();
 */
export class FakeEngine implements RequestPort {
    private readonly inner = new FakeEngineClient();
    private readonly handlers = new Map<string, FakeHandler>();
    private readonly requests: { readonly method: string; readonly params: unknown }[] = [];
    private queue: Promise<unknown> = Promise.resolve();

    /**
     * Every request so far, in order of arrival.
     *
     * @returns Op and params, the params as the wire carries them.
     * @example
     * fake.received.filter(r => r.method === 'vars.list').length;
     */
    get received(): readonly { readonly method: string; readonly params: unknown }[] { return this.requests; }

    /**
     * Sets the handler of one op; without one the op answers `op.unknown`.
     *
     * @param method - The op.
     * @param handler - Gives the reply for the params.
     * @returns This fake.
     * @example
     * fake.on('config.get', () => ({ result: { source: 'none' } }));
     */
    on(method: string, handler: FakeHandler): this {
        this.handlers.set(method, handler);
        return this;
    }

    /** @inheritdoc */
    request(method: string, params: unknown): Promise<unknown> {
        const sent: unknown = this.copy(params);
        this.requests.push({ method, params: sent });
        const reply = this.queue.then(() => this.answer(method, sent));
        this.queue = reply.catch(() => undefined);
        return reply;
    }

    /**
     * Makes this fake the engine of the bridge, with no vault selected.
     *
     * @param show - Where messages and questions go: by default messages nowhere, questions to VS Code.
     * @returns Disconnects it.
     * @example
     * const handle = fake.connect({ notifier: new RecordingNotifier(toasts), confirm: { ask: async () => true } });
     */
    connect({ notifier = new RecordingNotifier(), confirm = new VsConfirmPrompt() }: { notifier?: Notifier; confirm?: ConfirmPrompt } = {}): vscode.Disposable {
        const vault = new SessionVault();
        const watcher = new VaultWatcher(vault);
        const catalog = new MessageCatalog([CLIENT_MESSAGES, VARIABLES_MESSAGES, RENDERING_MESSAGES, INDEXES_MESSAGES, SNIPPETS_MESSAGES]);
        const errors = new ErrorPresenter(notifier, catalog, 'install hint', () => undefined);
        const conflicts = new ModalConflictPrompt(confirm);
        const parts = { port: this, vault, watcher, catalog, errors, confirm, conflicts, writes: new GuardedWrite(conflicts, errors) };
        return vscode.Disposable.from(connectBridge(parts), watcher);
    }

    /**
     * Runs the handler, then sends the request through the package's fake.
     *
     * @param method - The op.
     * @param params - Its params.
     * @returns The reply.
     * @example
     * await this.answer('config.get', {});
     */
    private async answer(method: string, params: unknown): Promise<unknown> {
        const op = method as Parameters<FakeEngineClient['on']>[0];
        const handler = this.handlers.get(method);
        if (handler) {
            const internal: Reply = { error: { code: 'op.internal', params: {} } };
            const reply = await Promise.resolve(params).then(handler).catch(() => internal);
            this.inner.on(op, 'error' in reply ? new EngineRequestError(reply.error) : this.copy(reply.result));
        }
        return this.inner.request(op, params as never);
    }

    /**
     * Sends a value through JSON, as the wire does.
     *
     * @param value - Any value.
     * @returns The copy.
     * @example
     * this.copy({ a: undefined }); // → {}
     */
    private copy(value: unknown): unknown {
        return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }
}

/** One engine op case, normalised from `op-cases/<method>/<name>.json`. */
export interface OpCase {
    readonly method: string; readonly name: string;
    readonly params: unknown;
    readonly expect?: unknown; readonly expectError?: string; readonly expectErrorParams?: Readonly<Record<string, string>>;
}

/**
 * Loads every op case except `system.ops/*`.
 *
 * @returns Cases with absent `params` normalised to `{}`; other fixture keys ignored.
 * @example
 * const cases = loadOpCases().filter(c => c.method === 'config.get');
 */
export function loadOpCases(): readonly OpCase[] {
    const root = path.join(FIXTURES, 'op-cases');
    return fs.readdirSync(root).filter(m => m !== 'system.ops').sort().flatMap(method =>
        fs.readdirSync(path.join(root, method)).filter(f => f.endsWith('.json')).sort().map(file => {
            const j = readJson(path.join('op-cases', method, file)) as Record<string, unknown>;
            return {
                method, name: file.slice(0, -5), params: j['params'] ?? {}, expect: j['expect'],
                expectError: j['expect_error'] as string | undefined,
                expectErrorParams: j['expect_error_params'] as Record<string, string> | undefined,
            };
        }));
}

function readJson(rel: string): unknown {
    return JSON.parse(fs.readFileSync(path.join(FIXTURES, rel), 'utf8'));
}
