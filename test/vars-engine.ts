import { createHash } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { FakeEngine, RecordingNotifier } from './fake-engine.js';
import { setSessionVault } from '../src/app/bridge.js';
import { varSets } from '../src/app/bridge.services.js';
import { VariablesTree } from '../src/variables/variables-tree.js';
import type { EngineArtifact } from '../src/types/engine.types.js';

import { recordedReadsByHash } from './recorded.js';

export { recordedSource } from './recorded.js';

/** Vault root every Variables command test points its handlers at; nothing is read from disk. */
export const VAULT = vscode.Uri.file('/v');

/**
 * A Variables tree over an empty listing, for a command that only refreshes it.
 *
 * @returns The tree.
 * @example
 * await handleAddVar(node, fakeTree(), io, VAULT);
 */
export function fakeTree(): VariablesTree {
    return new VariablesTree({ files: async () => [], onChange: () => new vscode.Disposable(() => undefined), invalidate: () => undefined }, varSets);
}

/** A fake engine serving `artifact.read` for registered files, plus the sinks tests assert on. */
export interface VarsEngine {
    readonly fake: FakeEngine;
    /** Registers `content` (must be a recorded source, found by hash) at vault-relative `rel`; returns its absolute path (what a tree node id carries). */
    serve(rel: string, content: string): string;
    /** The hash `serve` gave `content` — what the engine would be sent as `expectedHash`. */
    hashOf(content: string): string;
    /** Requests the fake received for `method`. */
    calls(method: string): { params: unknown }[];
    readonly toasts: string[];
    readonly modals: string[];
    dispose(): void;
}

/**
 * Starts a fake engine wired as the session engine (call in `setup`, `dispose` in `teardown`).
 *
 * @param confirmAnswer - Asked at every question for the user's answer (default accept).
 * @returns The harness.
 * @example
 * const eng = startVarsEngine();
 * const file = eng.serve('Variables/a.md', md);
 */
export function startVarsEngine(confirmAnswer: () => boolean = () => true): VarsEngine {
    const fake = new FakeEngine();
    const files = new Map<string, EngineArtifact>();
    const toasts: string[] = [], modals: string[] = [];
    const handle = fake.connect({
        notifier: new RecordingNotifier(toasts),
        confirm: { ask: async q => { modals.push(q.message); return confirmAnswer(); } },
    });
    setSessionVault(VAULT.fsPath);
    fake.on('artifact.read', p => {
        const hit = files.get((p as { path: string }).path);
        return hit ? { result: hit } : { error: { code: 'artifact.not_found', params: { path: (p as { path: string }).path } } };
    });
    const hashOf = (c: string): string => createHash('sha256').update(c).digest('hex');
    for (const m of ['vars.meta.tags', 'vars.subset.add', 'vars.subset.rename', 'vars.subset.describe', 'vars.subset.delete',
        'vars.var.add', 'vars.var.rename', 'vars.var.set', 'vars.var.delete']) {
        fake.on(m, p => ({ result: { path: (p as { path: string }).path, hash: 'after' } }));
    }
    fake.on('artifact.delete', p => ({ result: { path: (p as { path: string }).path } }));
    return {
        fake, hashOf, toasts, modals,
        calls: m => fake.received.filter(r => r.method === m),
        serve(rel, content) {
            const abs = path.posix.join(VAULT.fsPath, rel);
            const hash = hashOf(content);
            const hit = recordedReadsByHash().get(hash);
            if (!hit) { throw new Error(`unrecorded source for ${rel} (sha256 ${hash}) — record it with test/fixtures/engine/recorded/record.mjs`); }
            // The recorded reply is the engine's own; only the path fields follow where the test serves it.
            files.set(rel, { ...hit, filePath: rel, fileName: path.posix.basename(rel, '.md'), relativePath: rel.split('/').slice(1).join('/') });
            return abs;
        },
        dispose() { setSessionVault(undefined); handle.dispose(); },
    };
}

/**
 * Registers `setup`/`teardown` for a fake engine inside the calling suite.
 *
 * @returns Getter for the current test's harness.
 * @example
 * suite('x', () => { const eng = useVarsEngine(); test('y', () => { eng().serve(...); }); });
 */
export function useVarsEngine(confirmAnswer?: () => boolean): () => VarsEngine {
    let e: VarsEngine | undefined;
    setup(() => { e = startVarsEngine(confirmAnswer); });
    teardown(() => { e?.dispose(); e = undefined; });
    return () => { if (!e) { throw new Error('engine not started'); } return e; };
}
