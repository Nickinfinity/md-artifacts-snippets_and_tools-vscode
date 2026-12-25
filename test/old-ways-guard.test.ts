import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Keeps the old ways out: the frontmatter migration, the import of the settings the engine
 * took over, and the index scaffolder that nothing could reach.
 */
suite('old ways guard', () => {
    const root = path.resolve(__dirname, '../..');
    const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');

    const DELETED = [
        'src/commands/migrate.command.ts', 'src/engine/legacy-import.ts', 'src/ui/views/createIndexRunner.ts',
        'test/migrate-command.test.ts', 'test/engine-legacy-import.test.ts', 'test/create-index-runner.test.ts',
    ];

    for (const file of DELETED) {
        test(`${file} is gone`, () => {
            assert.strictEqual(fs.existsSync(path.join(root, file)), false);
        });
    }

    for (const word of ['migrate.frontmatter', 'MigrateResult', 'legacyImported', 'getLegacy', "'index.create'"]) {
        test(`no source says ${word}`, () => {
            const sources = fs.readdirSync(path.join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts'));
            assert.ok(sources.length > 50, 'the search has to see the sources');
            assert.deepStrictEqual(sources.filter(f => read(path.join('src', f)).includes(word)), []);
        });
    }

    test('the manifest offers neither the migration nor the old settings', () => {
        const { contributes } = JSON.parse(read('package.json')) as {
            contributes: { commands: Array<{ command: string }>; configuration: { properties: Record<string, unknown> } };
        };
        const offered = [...contributes.commands.map(c => c.command), ...Object.keys(contributes.configuration.properties)];
        assert.ok(offered.includes('mdArtifacts.engine.path'), 'the search has to see the settings');
        const old = /migrateFrontmatter|^mdArtifacts\.(vaultPath$|features\.)/;
        assert.deepStrictEqual(offered.filter(id => old.test(id)), []);
        assert.ok(!read('package.json').includes('migrateFrontmatter'), 'also not in a menu');
    });

    for (const file of ['package.nls.json', 'package.nls.es.json']) {
        test(`${file} keeps no text for them`, () => {
            const keys = Object.keys(JSON.parse(read(file)) as Record<string, string>);
            assert.deepStrictEqual(keys.filter(k => /migrateFrontmatter|mdArtifacts\.(vaultPath|features|legacy)\./.test(k)), []);
        });
    }
});
