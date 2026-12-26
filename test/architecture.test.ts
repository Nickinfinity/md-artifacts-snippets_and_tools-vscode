import * as assert from 'node:assert';
import * as path from 'node:path';
import {
	LayerRule, ModuleStateRule, OneDoorRule, PatternDocRule, RuleReport, type Door, type Layer,
} from 'md-artifacts-client-lib-ts/testing';
import { KNOWN_VIOLATIONS } from './architecture.allowlist.js';
import { UnusedExports } from './unused-exports.js';

const SRC = path.resolve(__dirname, '../../src');
const PACKAGE = 'md-artifacts-client-lib-ts';

/** What each folder may import. A file in no layer is a violation, so a new folder needs a row. */
const LAYERS: readonly Layer[] = [
	{ path: 'extension.ts', mayImport: ['vscode', 'app/'] },
	{
		path: 'app/', mayImport: [
			'node:', 'vscode', PACKAGE, 'app/', 'commands/', 'delivery/', 'kinds/', 'notes/', 'ports/', 'preview/',
			'settings/', 'shared/', 'types/', 'ui/', 'variables/',
		],
	},
	{ path: 'commands/', mayImport: ['node:', 'vscode', PACKAGE, 'app/', 'commands/', 'types/', 'ui/'] },
	{ path: 'ui/', mayImport: ['node:', 'vscode', PACKAGE, 'app/', 'commands/', 'preview/', 'shared/', 'types/', 'ui/'] },
	{ path: 'delivery/', mayImport: ['node:', 'vscode', PACKAGE, 'delivery/', 'kinds/', 'ports/', 'shared/', 'types/'] },
	{ path: 'ports/', mayImport: ['vscode'] },
	{ path: 'kinds/', mayImport: [PACKAGE, 'kinds/', 'ports/', 'types/'] },
	{ path: 'notes/', mayImport: [PACKAGE, 'notes/', 'shared/', 'types/'] },
	{
		// The two files of `ui/` hold frozen script texts; the rule compares a target with a `/` added.
		path: 'preview/', mayImport: [
			'vscode', PACKAGE, 'delivery/', 'kinds/', 'notes/', 'ports/', 'preview/', 'settings/', 'shared/', 'types/', 'variables/',
			'ui/panels/artifactPicker/preview.clientJs.js/', 'ui/panels/artifactPicker/webviewSnippets.js/',
		],
	},
	{ path: 'settings/', mayImport: ['vscode', PACKAGE, 'settings/', 'shared/'] },
	{ path: 'variables/', mayImport: ['vscode', PACKAGE, 'shared/', 'types/', 'variables/'] },
	{ path: 'shared/', mayImport: ['node:', 'vscode', 'highlight.js', PACKAGE, 'ports/', 'shared/', 'types/'] },
	{ path: 'types/', mayImport: [PACKAGE, 'types/'] },
];

/**
 * Nobody here starts a process or reads a file through Node: the package does both. The names as
 * strings too, because `process.getBuiltinModule('child_process')` is not an import.
 */
const DOORS: readonly Door[] = [
	{ kind: 'module', match: /^(?:child_process|cluster)$/, owners: [] },
	{ kind: 'string', match: /^(?:node:)?(?:child_process|cluster|process_wrap|spawn_sync)$/, owners: [] },
	{ kind: 'module', match: /^fs(?:\/promises)?$/, owners: [] },
	{ kind: 'string', match: /^(?:node:)?fs(?:\/promises)?$/, owners: [] },
];

suite('architecture', () => {
	test('src/ keeps the design rules, but for the known violations', function () {
		this.timeout(30_000);  // one compiler run over src
		const rules = [new PatternDocRule(), new ModuleStateRule(), new OneDoorRule(DOORS), new LayerRule(LAYERS), new UnusedExports(SRC)];
		const { scanned, violations } = new RuleReport(rules, KNOWN_VIOLATIONS).run(SRC);
		assert.ok(scanned.includes('extension.ts'));
		assert.deepStrictEqual(violations.map(v => `${v.path}:${v.line} ${v.rule} ${v.subject}`), []);
	});
});
