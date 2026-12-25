import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

const L10N = path.resolve(__dirname, '../../l10n');
/** The Spanish texts of the shared client package, one file per entry point in use. */
const PACKAGE_FILES = ['client', 'variables', 'rendering', 'indexes'] as const;

const read = (file: string): Record<string, string> => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;
const packaged = (name: string): Record<string, string> => read(require.resolve(`md-artifacts-client-lib-ts/l10n/${name}.es.json`));

/** VS Code reads only the bundle of the extension, so a text of the package that is missing here shows in English. */
suite('l10n of the shared client package', () => {
	for (const name of PACKAGE_FILES) {
		test(`the Spanish bundle holds every text of ${name}.es.json, word for word`, () => {
			const texts = packaged(name);
			const bundle = read(path.join(L10N, 'bundle.l10n.es.json'));
			assert.ok(Object.keys(texts).length > 0, `${name}.es.json is empty`);
			assert.deepStrictEqual(Object.fromEntries(Object.keys(texts).map(key => [key, bundle[key]])), texts);
		});
	}

	test('the English bundle holds every key of the package as its own text', () => {
		const keys = PACKAGE_FILES.flatMap(name => Object.keys(packaged(name)));
		const bundle = read(path.join(L10N, 'bundle.l10n.json'));
		assert.deepStrictEqual(keys.filter(key => bundle[key] !== key), []);
	});
});
