import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * The queue is `WebviewChannel` of the shared package and is tested there. Which messages
 * are events is this extension's: without them a save confirmation posted while the pane
 * is hidden is overwritten by the next one.
 */
suite('WebviewChannel wiring', () => {

    test('the navigator queues every sectionSaved and blockUpdated', () => {
        const source = fs.readFileSync(path.join(__dirname, '../../src/ui/panels/artifactPicker/navigator.ts'), 'utf8');
        assert.match(source, /const QUEUE_AS_EVENTS[^=]*= new Set\(\['sectionSaved', 'blockUpdated'\]\);/);
        assert.match(source, /new WebviewChannel\(QUEUE_AS_EVENTS\)/);
    });
});
