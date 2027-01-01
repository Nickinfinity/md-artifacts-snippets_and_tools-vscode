/**
 * In-process stand-in for the engine behind the bridge. Also loads the engine's op-case fixtures.
 */
import {
    EngineRequestError, GuardedCreate, SessionVault, type ArtifactGateway, type Note, type RequestPort, type TypesGateway,
} from 'md-artifacts-client-lib-ts/core';
import { RenderingFeature } from 'md-artifacts-client-lib-ts/features/rendering';
import { VariablesFeature } from 'md-artifacts-client-lib-ts/features/variables';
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
import { connectBridge, type BridgeParts, type ReadNote } from '../src/app/bridge.js';
import { forms, kinds, variableMapper, varSets } from '../src/app/bridge.services.js';
import { SNIPPETS_MESSAGES } from '../src/app/snippets-messages.js';
import { ContextKeys } from '../src/kinds/context-keys.js';
import { NoteMapper } from '../src/notes/note-mapper.js';
import { VsCommandRunner } from '../src/ports/command-runner.js';
import { VaultPlaces } from '../src/shared/vault-places.js';
import type { PrefillFn } from '../src/commands/capture/editor.capture.js';
import type { EngineArtifact, EngineErrorData } from '../src/types/engine.types.js';
import { VariablesStore } from '../src/variables/variables-store.js';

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
    /** The variables listing of the last `connect`. */
    store!: VariablesStore;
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
     *   `createPreview` stands in for the preview of the picker.
     * @returns Disconnects it.
     * @example
     * const handle = fake.connect({ notifier: new RecordingNotifier(toasts), confirm: { ask: async () => true } });
     */
    connect({
        notifier = new RecordingNotifier(), confirm = new VsConfirmPrompt(),
        createPreview = () => { throw new Error('this test gave no preview'); },
    }: { notifier?: Notifier; confirm?: ConfirmPrompt; createPreview?: BridgeParts['createPreview'] } = {}): vscode.Disposable {
        const vault = new SessionVault();
        const watcher = new VaultWatcher(vault);
        const catalog = new MessageCatalog([CLIENT_MESSAGES, VARIABLES_MESSAGES, RENDERING_MESSAGES, INDEXES_MESSAGES, SNIPPETS_MESSAGES]);
        const errors = new ErrorPresenter(notifier, catalog, 'install hint', () => undefined);
        const conflicts = new ModalConflictPrompt(confirm);
        const gateways = new FakeArtifacts(this);
        const artifacts = gateways.gateway();
        const places = new VaultPlaces(vault, { write: () => undefined });
        const variables = new VariablesFeature().create(this);
        const store = this.store = new VariablesStore(variables, watcher, places, vault, varSets);
        const disconnect = connectBridge({
            port: this, vault, watcher, errors, confirm, writes: new GuardedCreate(artifacts, conflicts, errors),
            artifacts, rendering: new RenderingFeature().create(this),
            notes: new NoteMapper(places, variableMapper),
            contextKeys: new ContextKeys(gateways.types(), new VsCommandRunner(vscode.commands), kinds),
            createPreview, indexRuns: { run: async () => undefined },
        });
        return vscode.Disposable.from(disconnect, store, watcher);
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

type GatewayModule = {
    readonly EngineArtifactGateway: {
        new (client: RequestPort, kinds: () => Promise<{ get(type: string): { readonly content: 'code' | 'variables' } }>): ArtifactGateway;
        note(reply: EngineArtifact, holdsVariables: boolean): Note;
    };
};
type TypesModule = { readonly EngineTypesGateway: new (client: RequestPort) => TypesGateway };

/**
 * The package's own gateways over scripted raw replies, for suites that script `artifact.*`.
 * The package does not export the classes, so they are loaded by their path in `dist/` (D-42), here and
 * nowhere else: a copy of its translation would be a second owner. If the package moves the file, this fails.
 *
 * Pattern: Factory
 *
 * @example
 * const note = await new FakeArtifacts(new FakeEngine().on('artifact.read', () => ({ result }))).gateway().read('a.md');
 */
export class FakeArtifacts {
    /**
     * @param port - What answers the raw requests.
     *
     * @example
     * new FakeArtifacts(fake);
     */
    constructor(private readonly port: RequestPort) {}

    /**
     * Builds the gateway.
     *
     * @returns The package's gateway over the port.
     *
     * @example
     * new FakeArtifacts(fake).gateway();
     */
    gateway(): ArtifactGateway {
        const { EngineArtifactGateway } = FakeArtifacts.load<GatewayModule>('engine-artifact-gateway.js');
        return new EngineArtifactGateway(this.port, () => Promise.resolve({
            get: type => ({ content: type === 'Variables' ? 'variables' : 'code' }),
        }));
    }

    /**
     * Builds the gateway of the types.
     *
     * @returns The package's gateway over the port.
     *
     * @example
     * await new FakeArtifacts(fake).types().list();
     */
    types(): TypesGateway {
        const { EngineTypesGateway } = FakeArtifacts.load<TypesModule>('engine-types-gateway.js');
        return new EngineTypesGateway(this.port);
    }

    /**
     * What a read of this reply gives the screens, at once, for suites that need no engine.
     *
     * @param reply - A raw `artifact.read` reply.
     * @param root - The vault it is placed in.
     * @returns The parsed file.
     *
     * @example
     * FakeArtifacts.parse(recordedRead('edit-1'), '/v').filePath;
     */
    static parse(reply: EngineArtifact, root: string): ReadNote {
        const { EngineArtifactGateway } = FakeArtifacts.load<GatewayModule>('engine-artifact-gateway.js');
        const vault = new SessionVault();
        vault.select(root);
        return new NoteMapper(new VaultPlaces(vault, { write: () => undefined }), variableMapper)
            .toParsed(EngineArtifactGateway.note(reply, reply.frontmatter.artifactType === 'Variables'));
    }

    /**
     * A prefill that answers with a recorded op case, through the package's gateway.
     *
     * @param name - Case of `artifact.prefill`.
     * @returns The call that a capture takes.
     *
     * @example
     * await captureEditor(selection, 'Snippet', FakeArtifacts.prefill('selection_tsx'));
     */
    static prefill(name: string): PrefillFn {
        const result = loadOpCases().find(c => c.method === 'artifact.prefill' && c.name === name)?.expect;
        const rendering = new RenderingFeature().create(new FakeEngine().on('artifact.prefill', () => ({ result })));
        return async source => forms.fromDraft(await rendering.draftFrom(source));
    }

    /**
     * Loads one gateway module of the package.
     *
     * @param file - Its file name.
     * @returns The module.
     *
     * @example
     * FakeArtifacts.load<TypesModule>('engine-types-gateway.js');
     */
    private static load<Module>(file: string): Module {
        const core = path.dirname(require.resolve('md-artifacts-client-lib-ts/core'));
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- a path the package does not export
        return require(path.join(core, 'gateways', file)) as Module;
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
