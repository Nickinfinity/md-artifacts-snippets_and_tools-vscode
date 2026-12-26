import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Drift guard: the app builds one `VariablesStore`. A second instance is a second cache that only
 * one writer invalidates. Cache identity is not observable from outside, so the source is read.
 */
suite('VariablesStore — one instance', () => {
    test('the app builds one store', () => {
        const srcRoot = path.resolve(__dirname, '..', '..', 'src');
        const builders = (fs.readdirSync(srcRoot, { recursive: true }) as string[])
            .filter(file => file.endsWith('.ts'))
            .flatMap(file => fs.readFileSync(path.join(srcRoot, file), 'utf8').split('\n')
                .filter(line => line.includes('new VariablesStore(') && !line.trimStart().startsWith('*'))
                .map(() => file.split(path.sep).join('/')));

        assert.deepStrictEqual(builders, ['app/snippets-app.ts']);
    });
});
