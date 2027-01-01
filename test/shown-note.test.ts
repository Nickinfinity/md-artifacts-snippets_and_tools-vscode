import * as assert from 'node:assert';
import { ShownNote } from '../src/preview/shown-note.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';

suite('ShownNote', () => {
	const note = (fileName: string): ParsedArtifactFile => ({ fileName }) as unknown as ParsedArtifactFile;

	test('the same note shown again is a new showing', () => {
		const shown = new ShownNote();
		const a = note('a');
		shown.show(a, { kind: 'single' });
		const first = shown.current;
		shown.show(a, { kind: 'single' });
		assert.notStrictEqual(shown.current, first);
	});

	test('a reload replaces the note and keeps the showing', () => {
		const shown = new ShownNote();
		shown.show(note('a'), { kind: 'single' });
		const started = shown.current;
		assert.ok(started);
		started.note = note('a, read again');
		assert.strictEqual(shown.current, started);
		assert.strictEqual(shown.current?.note.fileName, 'a, read again');
	});

	test('nothing is on screen at first and after clear', () => {
		const shown = new ShownNote();
		assert.strictEqual(shown.current, undefined);
		shown.show(note('a'), { kind: 'single' });
		shown.clear();
		assert.strictEqual(shown.current, undefined);
	});
});
