import * as assert from 'node:assert';
import { NoteRef, SessionVault } from 'md-artifacts-client-lib-ts/core';
import { IndexFeature } from 'md-artifacts-client-lib-ts/features/indexes';
import { CLIENT_MESSAGES, MessageCatalog } from 'md-artifacts-client-lib-ts/vscode';
import { INDEXES_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/indexes';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { FakeArtifacts, FakeEngine, RecordingNotifier } from './fake-engine.js';
import { recordedRead } from './recorded.js';
import { variableMapper } from '../src/app/bridge.services.js';
import { SNIPPETS_MESSAGES } from '../src/app/snippets-messages.js';
import type { DestinationPicker } from '../src/delivery/destination-picker.js';
import { IndexRunFlow } from '../src/delivery/index-run-flow.js';
import type { StepDelivery } from '../src/delivery/step-delivery.js';
import { NoteMapper } from '../src/notes/note-mapper.js';
import { VaultPlaces } from '../src/shared/vault-places.js';
import type { BatchOutcome, DestCandidate } from '../src/types/multi-index.types.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import type { EngineArtifact } from '../src/types/engine.types.js';

/**
 * `IndexRunFlow` over the package's index gateway and the fake engine, with a
 * stubbed destination choice and a recording `StepDelivery`.
 *
 * The vault side is the engine's recorded `index.plan` / `artifact.read` replies;
 * the workspace side is a fresh temp directory per test.
 */

/** Synthetic vault path — the runner reads through the fake engine, never this directory. */
const FIXTURE_DIR = path.join(os.tmpdir(), 'multi-index-fixture-vault');

/** The index as the navigator hands it over: the recorded engine read, with the test's `ref`. */
function readIndexArtifact(fileName: string): ParsedArtifactFile {
    const rec = fileName === 'index.md' ? 'mi-index' : 'mi-hostile-index';
    const parsed = FakeArtifacts.parse(recordedRead(rec), FIXTURE_DIR);
    return { ...parsed, ref: new NoteRef(`Templates/${fileName}`, 'h-index') };
}

const STEPS = [
    { raw: 'dir_2/subdir1/Button', relPath: 'dir_2/subdir1/Button.md', relDir: 'dir_2/subdir1', candidates: ['dir_2/subdir1', 'src/components'], def: 'javascript' },
    { raw: 'dir_2/subdir1/Button.test.md', relPath: 'dir_2/subdir1/Button.test.md', relDir: 'dir_2/subdir1', candidates: ['dir_2/subdir1'], def: 'python' },
    { raw: 'dir_1/barrel', relPath: 'dir_1/barrel.md', relDir: 'dir_1', candidates: ['dir_1'], def: 'ruby' },
];

/** An `artifact.read` reply for a Template whose only var is `VK-language`. */
function readReply(rel: string, def: string): EngineArtifact {
    return {
        filePath: rel, fileName: path.posix.basename(rel, '.md'), relativePath: rel.split('/').slice(1).join('/'),
        frontmatter: { artifactType: 'Template' }, code: 'x <VK-language>',
        vars: [{ name: 'VK-language', defaultValue: def }], blocks: [], hash: `h-${rel}`,
    } as EngineArtifact;
}

/** Fake engine serving `index.plan` (the given reply) and `artifact.read` for the three steps. */
function startFake(plan: unknown = { steps: STEPS, rejected: [] }): FakeEngine {
    return new FakeEngine()
        .on('index.plan', () => ({ result: plan }))
        .on('artifact.read', p => {
            const rel = (p as { path: string }).path;
            const hit = STEPS.find(st => `Templates/${st.relPath}` === rel) ?? { def: 'x' };
            return { result: readReply(rel, hit.def) };
        });
}

type Choose = DestinationPicker['choose'];

/** Always picks the mirrored (first) candidate. */
const firstCandidate: Choose = async ({ workspaceRoot, candidates }) => vscode.Uri.joinPath(workspaceRoot, candidates[0].relPath);

/** Records every delivered step and how often the run ended. */
class StepRecorder implements StepDelivery {
    calls: { artifact: ParsedArtifactFile; destDir: vscode.Uri }[] = [];
    ends = 0;
    /** Per-call override, keyed by call index (0-based); default is `written`. */
    outcomes = new Map<number, BatchOutcome['kind']>();

    deliver(artifact: ParsedArtifactFile, destDir: vscode.Uri): Promise<BatchOutcome> {
        const kind = this.outcomes.get(this.calls.length) ?? 'written';
        this.calls.push({ artifact, destDir });
        return Promise.resolve(kind === 'written'
            ? { kind, vars: { 'VK-language': 'java' }, filePath: path.join(destDir.fsPath, 'out') }
            : { kind });
    }

    end(): void { this.ends++; }
}

/** One fake engine and workspace per test, and everything a run leaves behind. */
class Bench {
    fake = new FakeEngine();
    workspaceDir = '';
    outsideDir = '';
    readonly toasts: string[] = [];
    readonly lines: string[] = [];
    readonly steps = new StepRecorder();

    get root(): vscode.Uri { return vscode.Uri.file(this.workspaceDir); }

    async run({ choose = firstCandidate, index = readIndexArtifact('index.md'), from = '' }: { choose?: Choose; index?: ParsedArtifactFile; from?: string } = {}): Promise<void> {
        const vault = new SessionVault();
        vault.select('/v');
        const flow = new IndexRunFlow(
            new IndexFeature().create(this.fake),
            new FakeArtifacts(this.fake).gateway(),
            new NoteMapper(new VaultPlaces(vault, { write: () => undefined }), variableMapper),
            { choose },
            new MessageCatalog([CLIENT_MESSAGES, INDEXES_MESSAGES, SNIPPETS_MESSAGES]),
            new RecordingNotifier(this.toasts),
            { write: line => { this.lines.push(line); } },
        );
        await flow.run(index, { workspaceRoot: this.root, from, steps: this.steps });
    }

    reads(): string[] {
        return this.fake.received.filter(r => r.method === 'artifact.read').map(r => (r.params as { path: string }).path);
    }

    static use(plan?: unknown): () => Bench {
        let bench: Bench | undefined;
        setup(() => {
            bench = new Bench();
            bench.fake = startFake(plan);
            bench.workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'index-run-flow-test-'));
            bench.outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'index-run-flow-test-'));
        });
        teardown(() => {
            fs.rmSync(bench!.workspaceDir, { recursive: true, force: true });
            fs.rmSync(bench!.outsideDir, { recursive: true, force: true });
        });
        return () => bench!;
    }
}

// ── Plan comes from the engine ───────────────────────────────────────────────

suite('IndexRunFlow — index.plan', () => {

    const ok = JSON.parse(fs.readFileSync(path.join(__dirname, '../../test/fixtures/engine/op-cases/index.plan/ok.json'), 'utf8')).expect;
    const bench = Bench.use(ok);

    test('index.plan/ok: the 3 non-skipped steps are delivered; sub/snip and sub/nested-index are never read', async () => {
        await bench().run();

        assert.deepStrictEqual(bench().steps.calls.map(c => c.artifact.ref?.path), ['Templates/edit.md', 'Templates/sub/widget.md', 'Templates/edit.md']);
        assert.ok(!bench().reads().some(r => r.includes('snip') || r.includes('nested-index')), 'skipped steps are never read');
        const plan = bench().fake.received.find(r => r.method === 'index.plan');
        assert.deepStrictEqual(plan?.params, { path: 'Templates/index.md', mirrorFrom: '' });
        assert.strictEqual(bench().toasts.at(-1), 'Multi-Template: 3 files written, 2 skipped.');
    });

    test('the clicked folder goes to the engine, which mirrors the index from there', async () => {
        await bench().run({ from: 'src/app' });
        const plan = bench().fake.received.find(r => r.method === 'index.plan');
        assert.deepStrictEqual(plan?.params, { path: 'Templates/index.md', mirrorFrom: 'src/app' });
    });
});

// ── Full run — success path ──────────────────────────────────────────────────

suite('IndexRunFlow — run (success)', () => {

    const bench = Bench.use();

    test('each step is delivered into the chosen dir; the flow itself creates nothing and ends once', async () => {
        await bench().run();

        assert.deepStrictEqual(bench().steps.calls.map(c => c.destDir.fsPath),
            ['dir_2/subdir1', 'dir_2/subdir1', 'dir_1'].map(d => path.join(bench().workspaceDir, d)));
        assert.deepStrictEqual(bench().reads(), STEPS.map(st => `Templates/${st.relPath}`), 'step.path is joined once');
        assert.deepStrictEqual(fs.readdirSync(bench().workspaceDir), [], 'no folder chain is created by the flow');
        assert.strictEqual(bench().steps.ends, 1);
        assert.deepStrictEqual(bench().toasts, ['Multi-Template: 3 files written, 0 skipped.']);
    });

    test('candidates: first is the mirror, rest come from the index; the target is the note\'s file name', async () => {
        const seen: { candidates: readonly DestCandidate[]; targetName: string }[] = [];
        await bench().run({ choose: async ({ candidates, targetName }) => { seen.push({ candidates, targetName }); return undefined; } });

        assert.deepStrictEqual(seen[0].candidates, [
            { relPath: 'dir_2/subdir1', label: 'dir_2/subdir1', detail: 'Suggested — mirrors the index' },
            { relPath: 'src/components', label: 'src/components', detail: 'From the index' },
        ]);
        assert.deepStrictEqual(seen.map(s => s.targetName), ['Button.md', 'Button.test.md', 'barrel.md']);
        assert.strictEqual(bench().steps.calls.length, 0, 'Escape skips the step');
        assert.strictEqual(bench().toasts.at(-1), 'Multi-Template: 0 files written, 3 skipped.');
    });

    test('carry-over reaches step 2: its VK-language default equals step 1\'s submitted value', async () => {
        await bench().run();

        const defaults = bench().steps.calls.map(c => c.artifact.vars.find(v => v.name === 'VK-language')?.defaultValue);
        assert.deepStrictEqual(defaults.slice(0, 2), ['javascript', 'java']);
    });
});

// ── Skip / abort semantics ───────────────────────────────────────────────────

suite('IndexRunFlow — run (skip / abort)', () => {

    const bench = Bench.use();

    test('a skipped outcome on step 2 leaves step 3 running', async () => {
        bench().steps.outcomes.set(1, 'skipped').set(2, 'skipped');

        await bench().run();

        assert.strictEqual(bench().steps.calls.length, 3);
        assert.strictEqual(bench().toasts.at(-1), 'Multi-Template: 1 file written, 2 skipped.');
    });

    test('an aborted outcome on step 2 stops the run, which still ends once', async () => {
        bench().steps.outcomes.set(1, 'aborted');

        await bench().run();

        assert.strictEqual(bench().steps.calls.length, 2);
        assert.strictEqual(bench().steps.ends, 1);
        assert.strictEqual(bench().toasts.at(-1), 'Multi-Template: 1 file written, 0 skipped. Run cancelled.');
    });

    test('an engine error of one step is shown and skips only that step', async () => {
        bench().fake.on('artifact.read', () => ({ error: { code: 'path.not_found', params: { path: 'x.md' } } }));

        await bench().run();

        assert.strictEqual(bench().toasts.length, 4);
        assert.ok(bench().toasts[0].startsWith('Multi-Template: "dir_2/subdir1/Button" skipped: '), bench().toasts[0]);
        assert.ok(bench().toasts[0].includes('x.md'));
        assert.strictEqual(bench().toasts.at(-1), 'Multi-Template: 0 files written, 3 skipped.');
    });
});

// ── Security — workspace containment, before the delivery ───────────────────

suite('IndexRunFlow — workspace containment', () => {

    const bench = Bench.use();

    test('a chosen folder outside the workspace is never delivered to', async () => {
        await bench().run({ choose: async () => vscode.Uri.file(bench().outsideDir) });

        assert.strictEqual(bench().steps.calls.length, 0);
        assert.deepStrictEqual(fs.readdirSync(bench().outsideDir), []);
        assert.strictEqual(bench().toasts[0], 'Multi-Template: "dir_2/subdir1/Button" skipped: destination is outside the workspace.');
        assert.strictEqual(bench().toasts.at(-1), 'Multi-Template: 0 files written, 3 skipped.');
    });

    test('a candidate of the engine that climbs out is never delivered to', async () => {
        bench().fake.on('index.plan', () => ({ result: { steps: [{ ...STEPS[0], candidates: ['../escape'] }], rejected: [] } }));

        await bench().run();

        assert.strictEqual(bench().steps.calls.length, 0);
    });
});

// ── Rejected index entries ───────────────────────────────────────────────────

suite('IndexRunFlow — rejected entries', () => {

    const bench = Bench.use({ steps: [STEPS[0]], rejected: [{ raw: '../../etc/passwd', code: 'path.parent_segment' }, { raw: '/etc/passwd', code: 'path.absolute' }] });

    test('rejected links are named in one warning and never delivered', async () => {
        await bench().run({ index: readIndexArtifact('hostile-index.md') });

        assert.strictEqual(bench().steps.calls.length, 1);
        assert.strictEqual(bench().toasts.length, 2);
        assert.ok(bench().toasts[0].startsWith('Multi-Template: 2 entries skipped: ../../etc/passwd ('), bench().toasts[0]);
        assert.ok(bench().toasts[0].includes('; /etc/passwd ('));
    });
});

// ── A run that cannot be planned ─────────────────────────────────────────────

suite('IndexRunFlow — no plan', () => {

    const bench = Bench.use();

    test('an index.plan error is shown in words, and the run ends once', async () => {
        bench().fake.on('index.plan', () => ({ error: { code: 'vault.not_selected', params: {} } }));

        await bench().run();

        const words = new MessageCatalog([CLIENT_MESSAGES]).error({ code: 'vault.not_selected', params: {} });
        assert.deepStrictEqual(bench().toasts, [
            `Multi-Template: index could not be planned: ${words}`,
            'Multi-Template: 0 files written, 0 skipped.',
        ]);
        assert.deepStrictEqual(bench().lines, [`[multiIndex] index could not be planned: ${words}`]);
        assert.strictEqual(bench().steps.ends, 1);
    });

    test('an index without an engine path plans nothing, and the run ends once', async () => {
        const index = readIndexArtifact('index.md');
        delete index.ref;

        await bench().run({ index });

        assert.strictEqual(bench().fake.received.length, 0);
        assert.strictEqual(bench().steps.ends, 1);
    });
});
