import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ── Drift guard ─────────────────────────────────────────────────────────────

/**
 * The rule is `VaultPath.isWithin` of the shared package. Anything here spelling
 * `endsWith(path.sep)` is a second copy of it — which is how three earlier
 * versions came to disagree about normalisation.
 */
suite('containment rule has no own implementation', () => {

	test('no src/ file spells the prefix-with-separator rule', () => {
		const srcDir = path.join(__dirname, '../../src');
		const offenders: string[] = [];

		const walk = (dir: string): void => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) { walk(full); continue; }
				if (!entry.name.endsWith('.ts')) { continue; }
				if (fs.readFileSync(full, 'utf8').includes('endsWith(path.sep)')) {
					offenders.push(path.relative(srcDir, full));
				}
			}
		};
		walk(srcDir);

		assert.deepStrictEqual(
			offenders,
			[],
			`containment rule re-implemented, use VaultPath.isWithin: ${offenders.join(', ')}`,
		);
	});
});
