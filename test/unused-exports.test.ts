import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { UnusedExports, type AllowEntry } from './unused-exports.js';

/** Unused by the source on purpose: VS Code, a manifest guard or a test reads each one. */
const ALLOWED: readonly AllowEntry[] = [
	['extension.ts', 'activate'],
	['extension.ts', 'deactivate'],
	['types/constants.ts', 'VARIABLES_ROW_ACTIONS'],
	['types/constants.ts', 'VARIABLES_INLINE_WHEN'],
	['ui/views/variablesView.provider.ts', 'VARIABLE_CONTEXT_VALUES'],
	// Only tests call it; H2.3 deletes it.
	['services/confirm.service.ts', 'setConfirmSink'],
].map(([file, subject]) => ({ rule: 'unused-export', path: file!, subject: subject! }));

suite('unused exports', () => {

	test('every export under src has a user', function () {
		this.timeout(30_000);  // one compiler run over src
		const found = new UnusedExports(path.resolve(__dirname, '../../src')).report(ALLOWED);
		assert.deepStrictEqual(found.map(v => `${v.path}:${v.line} ${v.rule} ${v.subject}`), []);
	});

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
			const found = new UnusedExports(root).report([{ rule: 'unused-export', path: 'a.ts', subject: 'gone' }]);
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
