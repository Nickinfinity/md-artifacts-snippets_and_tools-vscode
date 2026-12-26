import * as assert from 'node:assert';
import { VariableSources } from '../src/preview/variable-sources.js';

suite('VariableSources', () => {

    test('a cleared source is no longer listed', () => {
        const sources = new VariableSources();
        sources.set('VK-host', 'Local');
        sources.set('VK-port', 'Local');
        sources.remove('VK-host');
        assert.deepStrictEqual(Object.entries(sources.all()), [['VK-port', 'Local']]);
    });

    test('all() has no entry that nobody set: the object has no prototype', () => {
        const all = new VariableSources().all();
        assert.strictEqual(all['constructor'], undefined);
        assert.strictEqual(Object.getPrototypeOf(all), null);
    });

    test('a variable named __proto__ is listed like any other', () => {
        const sources = new VariableSources();
        sources.set('__proto__', 'Hostile');
        assert.deepStrictEqual(Object.entries(sources.all()), [['__proto__', 'Hostile']]);
    });

    test('clear() forgets every source, and an earlier snapshot keeps its entries', () => {
        const sources = new VariableSources();
        sources.set('VK-host', 'Local');
        const before = sources.all();
        sources.clear();
        assert.deepStrictEqual(Object.keys(sources.all()), []);
        assert.deepStrictEqual(Object.keys(before), ['VK-host']);
    });
});
