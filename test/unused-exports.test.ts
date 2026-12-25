import * as assert from 'node:assert';
import { RuleReport } from 'md-artifacts-client-lib-ts/testing';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { UnusedExports } from './unused-exports.js';

suite('unused exports', () => {
	test('the rule names an unused export and a stale allowlist entry', function () {
		this.timeout(30_000);
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unused-exports-'));
		try {
			fs.writeFileSync(path.join(root, 'a.ts'), [
				'export const own = 1;',
				'export const viaOwn = own;',
				'export const imported = 2;',
				'export const reExported = 3;',
				'export function planted(): void { /* no user */ }',
				'const local = 4;',
				'export { local };',
				'export const short = local;',
				'export function loop(): void { loop(); }',
				'export interface Tree { kids: Tree[] }',
			].join('\n'));
			fs.writeFileSync(path.join(root, 'b.ts'), [
				"import { viaOwn, imported } from './a.js';",
				"import * as a from './a.js';",
				"export { reExported } from './a.js';",
				'const short = a.short;',
				'export const all = { viaOwn, short };',
				'all;',
			].join('\n'));
			const known = [{ rule: 'unused-export', path: 'a.ts', subject: 'gone' }];
			const { violations: found } = new RuleReport([new UnusedExports(root)], known).run(root);
			assert.deepStrictEqual(found.map(v => `${v.path}:${v.line} ${v.rule} ${v.subject}`), [
				'a.ts:3 unused-export imported',
				'a.ts:4 unused-export reExported',
				'a.ts:5 unused-export planted',
				'a.ts:9 unused-export loop',
				'a.ts:10 unused-export Tree',
				'b.ts:3 unused-export reExported',
				'a.ts:1 stale-allowlist unused-export: gone',
			]);
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});
