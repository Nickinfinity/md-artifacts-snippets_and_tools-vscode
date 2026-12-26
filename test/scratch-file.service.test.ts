import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ScratchFiles } from '../src/shared/scratch-files.js';

/**
 * `ScratchFiles` is the one authority for temp-edit files in extension storage.
 *
 * A hostile `baseName` must be **rejected**, never slugged into an accepted write:
 * the slug of `../../evil` is an innocent `evil`.
 */

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeTmpDir(): vscode.Uri {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-file-test-'));
    return vscode.Uri.file(dir);
}

async function readFile(uri: vscode.Uri): Promise<string> {
    const bytes = await vscode.workspace.fs.readFile(uri);
    return new TextDecoder().decode(bytes);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
    try {
        await vscode.workspace.fs.stat(uri);
        return true;
    } catch {
        return false;
    }
}

class Scratch {
    static files(storageUri: vscode.Uri): ScratchFiles {
        return new ScratchFiles(storageUri, vscode.workspace.fs);
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

suite('ScratchFiles', () => {

    // ── Happy path ───────────────────────────────────────────────────────────

    test('create writes content at <storageUri>/<subdir>/<slug>.<ext>', async () => {
        const storageUri = makeTmpDir();
        const uri = await Scratch.files(storageUri).create({ subdir: 'blockEdit',
            baseName: 'My Block Title',
            ext: 'ts',
            content: 'const x = 1;',
        });
        assert.notStrictEqual(uri, undefined);
        assert.ok(uri!.fsPath.endsWith(path.join('blockEdit', 'my-block-title.ts')));
        assert.strictEqual(await readFile(uri!), 'const x = 1;');
    });

    test('create creates the subdir when absent', async () => {
        const storageUri = makeTmpDir();
        const uri = await Scratch.files(storageUri).create({ subdir: 'blockEdit',
            baseName: 'fresh',
            ext: 'js',
            content: 'x',
        });
        assert.notStrictEqual(uri, undefined);
        const dirStat = await vscode.workspace.fs.stat(vscode.Uri.joinPath(storageUri, 'blockEdit'));
        assert.ok((dirStat.type & vscode.FileType.Directory) !== 0);
    });

    // ── Hostile base names — rejected, not sanitised ───────────────────────────

    test('a parent-directory traversal base name is rejected', async () => {
        const storageUri = makeTmpDir();
        const result = await Scratch.files(storageUri).create({ subdir: 'x', baseName: '../../evil', ext: 'ts', content: '',
        });
        assert.strictEqual(result, undefined);
    });

    test('a traversal base name never even creates the subdir — rejected before any write', async () => {
        const storageUri = makeTmpDir();
        await Scratch.files(storageUri).create({ subdir: 'x', baseName: '../../evil', ext: 'ts', content: 'x' });
        // Rejection happens before mkdir+write, and it must not have been
        // slugged into an accepted "evil.ts" write inside storageUri/x either.
        assert.strictEqual(await exists(vscode.Uri.joinPath(storageUri, 'x')), false);
        assert.strictEqual(await exists(vscode.Uri.joinPath(storageUri, 'x', 'evil.ts')), false);
    });

    test('an absolute-path base name is rejected', async () => {
        const storageUri = makeTmpDir();
        const result = await Scratch.files(storageUri).create({ subdir: 'x', baseName: '/etc/passwd', ext: 'ts', content: '',
        });
        assert.strictEqual(result, undefined);
    });

    test('an absolute-path base name never writes to that absolute location', async () => {
        const storageUri = makeTmpDir();
        await Scratch.files(storageUri).create({ subdir: 'x', baseName: '/etc/passwd', ext: 'ts', content: 'x' });
        assert.strictEqual(await exists(vscode.Uri.file('/etc/passwd.ts')), false);
    });

    test('a base name that slugifies to empty is rejected', async () => {
        const storageUri = makeTmpDir();
        const result = await Scratch.files(storageUri).create({ subdir: 'x', baseName: '!!!', ext: 'ts', content: '',
        });
        assert.strictEqual(result, undefined);
    });

    test('`../../x` is refused and nothing exists outside storage', async () => {
        const outer = makeTmpDir();
        const storageUri = vscode.Uri.joinPath(outer, 'storage');
        for (const baseName of ['../../x', '../../../x', '/x']) {
            assert.strictEqual(await Scratch.files(storageUri).create({ subdir: 'x', baseName, ext: 'ts', content: 'x' }), undefined);
        }
        assert.deepStrictEqual(fs.readdirSync(outer.fsPath), []);
    });

    test('a traversal extension is refused and nothing is written', async () => {
        const outer = makeTmpDir();
        const storageUri = vscode.Uri.joinPath(outer, 'storage');
        const request = { subdir: 'x', baseName: 'fine', ext: 'ts/../../../../out', content: 'x' };
        assert.strictEqual(await Scratch.files(storageUri).create(request), undefined);
        assert.deepStrictEqual(fs.readdirSync(outer.fsPath), []);
    });

    test('the storage root itself is refused as a subfolder, nothing is written', async () => {
        const storageUri = makeTmpDir();
        for (const subdir of ['', '.', 'a/..']) {
            assert.strictEqual(await Scratch.files(storageUri).create({ subdir, baseName: 'fine', ext: 'ts', content: 'x' }), undefined);
        }
        assert.deepStrictEqual(fs.readdirSync(storageUri.fsPath), []);
    });

    // ── Hostile subdir — rejected, not sanitised ────────────────────────────────
    // `vscode.Uri.joinPath` normalises `..`, so `subdir` is exactly as untrusted
    // as `baseName` and must go through the same containment gate.

    test('a parent-directory traversal subdir is rejected', async () => {
        const storageUri = makeTmpDir();
        const result = await Scratch.files(storageUri).create({ subdir: '../../evil-dir', baseName: 'fine', ext: 'ts', content: '',
        });
        assert.strictEqual(result, undefined);
    });

    test('a traversal subdir never creates the escape target', async () => {
        const storageUri = makeTmpDir();
        // One level up from storageUri is os.tmpdir() itself — a deterministic,
        // writable-if-the-guard-were-missing target, unlike '../../evil-dir'
        // (which could land outside any writable dir and pass for the wrong
        // reason: OS permission denial rather than our own containment check).
        const escapeTarget = path.join(os.tmpdir(), 'scratch-file-escape-marker');
        await Scratch.files(storageUri).create({ subdir: '../scratch-file-escape-marker', baseName: 'fine', ext: 'ts', content: 'x' });
        assert.strictEqual(fs.existsSync(escapeTarget), false, 'a hostile subdir must not create anything outside storageUri');
    });

    // ── dispose ──────────────────────────────────────────────────────────────

    test('remove deletes the file', async () => {
        const storageUri = makeTmpDir();
        const uri = await Scratch.files(storageUri).create({ subdir: 'blockEdit', baseName: 'to-delete', ext: 'ts', content: 'x',
        });
        assert.notStrictEqual(uri, undefined);
        assert.strictEqual(await exists(uri!), true);
        await Scratch.files(storageUri).remove(uri!);
        assert.strictEqual(await exists(uri!), false);
    });

    test('remove on an already-missing file does not throw', async () => {
        const storageUri = makeTmpDir();
        const ghost = vscode.Uri.joinPath(storageUri, 'blockEdit', 'never-existed.ts');
        await assert.doesNotReject(Scratch.files(storageUri).remove(ghost));
    });

    // ── sweep ─────────────────────────────────────────────────────────

    test('sweep removes every leftover file in the subdir', async () => {
        const storageUri = makeTmpDir();
        await Scratch.files(storageUri).create({ subdir: 'blockEdit', baseName: 'orphan-one', ext: 'ts', content: 'a' });
        await Scratch.files(storageUri).create({ subdir: 'blockEdit', baseName: 'orphan-two', ext: 'ts', content: 'b' });

        const dir = vscode.Uri.joinPath(storageUri, 'blockEdit');
        const before = await vscode.workspace.fs.readDirectory(dir);
        assert.strictEqual(before.length, 2);

        await Scratch.files(storageUri).sweep('blockEdit');

        const after = await vscode.workspace.fs.readDirectory(dir);
        assert.strictEqual(after.length, 0);
    });

    test('sweep on a subdir that does not exist is a no-op, not an error', async () => {
        const storageUri = makeTmpDir();
        await assert.doesNotReject(Scratch.files(storageUri).sweep('blockEdit'));
    });

    // ── sweep — hostile subdir, rejected not sanitised ───────────────────

    test('sweep with a traversal subdir deletes nothing outside storageUri', async () => {
        const storageUri = makeTmpDir();
        // A sibling directory with a bait file — outside storageUri, and what a
        // missing containment check on `subdir` would expose to the delete loop.
        const victimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-file-victim-'));
        const baitFile = path.join(victimDir, 'bait.txt');
        fs.writeFileSync(baitFile, 'do not delete');

        const subdir = path.join('..', path.basename(victimDir));
        await assert.doesNotReject(Scratch.files(storageUri).sweep(subdir));

        assert.strictEqual(fs.existsSync(baitFile), true, 'sweep must not touch a directory outside storageUri');
        assert.strictEqual(fs.existsSync(victimDir), true, 'sweep must not touch a directory outside storageUri');
    });

	// ── The storage root is not a subdirectory ───────────────────────────────

	test("sweep refuses a subdir that resolves to the storage root itself", async () => {
		// `''` and `'.'` are *contained* — isWithin accepts them — but they name
		// the root, not a subdirectory, so sweeping them empties the whole storage
		// dir instead of one scratch folder. Unreachable today (both callers pass
		// module constants), pinned because the sink is a delete loop.
		//
		// The bait is a FILE AT THE ROOT, deliberately. A file nested inside a
		// subdirectory survives either way: `fs.delete` on a non-empty directory
		// throws without `recursive`, and sweep swallows per-entry errors —
		// so a nested bait makes this test pass against the unguarded code too.
		// That version was written first and proved green with the guard removed,
		// which is exactly the decoration this repo's rules reject.
		const root = makeTmpDir();
		const bait = vscode.Uri.joinPath(root, 'bait.txt');
		await vscode.workspace.fs.writeFile(bait, new TextEncoder().encode('keep me'));

		for (const subdir of ['', '.']) {
			await Scratch.files(root).sweep(subdir);
			assert.strictEqual(
				await readFile(bait), 'keep me',
				`sweep('${subdir}') deleted a file at the storage root`,
			);
		}
	});
});

suite('ScratchFiles.slug', () => {
    test('Hello World → hello-world', () => {
        assert.strictEqual(ScratchFiles.slug('Hello World'), 'hello-world');
    });

    test('punctuation collapses to single dash', () => {
        assert.strictEqual(ScratchFiles.slug('Hello World!!'), 'hello-world');
    });

    test('multiple internal runs collapse to single dash', () => {
        assert.strictEqual(ScratchFiles.slug('foo   bar___baz'), 'foo-bar-baz');
    });

    test('leading / trailing dashes stripped', () => {
        assert.strictEqual(ScratchFiles.slug('---hello---'), 'hello');
    });

    test('whitespace-only → empty string', () => {
        assert.strictEqual(ScratchFiles.slug('   '), '');
    });

    test('alphanumeric preserved', () => {
        assert.strictEqual(ScratchFiles.slug('Phase 0.5'), 'phase-0-5');
    });

    test('unicode reduced to dashes (ASCII slug)', () => {
        // No transliteration — non-[a-z0-9] runs become a single dash.
        assert.strictEqual(ScratchFiles.slug('café'), 'caf');
    });

    // ── Relocated from block-edit-helpers.test.ts ─────────────────────────
    // These covered `blockEditor.helpers.slug`, a byte-identical third copy
    // deleted in Phase 1 of the services-dry refactor. Kept verbatim so the
    // surviving implementation still answers for every case the copy did.

    test('lowercases and hyphenates spaced words', () => {
        assert.strictEqual(ScratchFiles.slug('My Snippet Title'), 'my-snippet-title');
    });

    test('strips punctuation', () => {
        assert.strictEqual(ScratchFiles.slug('Hello, World!'), 'hello-world');
    });

    test('trims and collapses surrounding whitespace', () => {
        assert.strictEqual(ScratchFiles.slug('  Trim  Me  '), 'trim-me');
    });

    test('leaves an already-slugged string unchanged', () => {
        assert.strictEqual(ScratchFiles.slug('already-slug'), 'already-slug');
    });

    // ── Relocated from varSetController's private slugify ─────────────────
    // Its empty-input fallback ('untitled-variable-set') now lives at the
    // call site, so the shared function's contract is: empty in, empty out.

    test('punctuation-only title yields an empty slug (caller supplies the fallback)', () => {
        assert.strictEqual(ScratchFiles.slug('!!!'), '');
    });

    test('Local Development! → local-development', () => {
        assert.strictEqual(ScratchFiles.slug('Local Development!'), 'local-development');
    });
});
