import * as assert from 'node:assert';
import * as path from 'node:path';
import { NoteRef, SessionVault, type Note, type NoteDraft } from 'md-artifacts-client-lib-ts/core';
import { VariableMapper } from '../src/shared/variable-mapper.js';
import { FormModelMapper } from '../src/notes/form-model-mapper.js';
import { NoteMapper } from '../src/notes/note-mapper.js';
import { VaultPlaces } from '../src/shared/vault-places.js';
import type { ArtifactFormModel } from '../src/types/artifact-form.types.js';

const vault = new SessionVault();
vault.select(path.resolve('/v'));
const notes = new NoteMapper(new VaultPlaces(vault, { write: () => undefined }), new VariableMapper());
const mapper = new FormModelMapper(new VariableMapper());

const form = (over: Partial<ArtifactFormModel> = {}): ArtifactFormModel => ({
    artifactType: 'AIPrompt', title: 'T', description: '', tags: [],
    blocks: [{ heading: '', description: '', language: '', code: 'x', vars: [] }], ...over,
});

suite('form model mapper', () => {
    test('layout goes from note through the form back untouched', () => {
        const layout = { layout: { payload: 'flags' }, index: true, paths: ['src'] };
        const note: Note = {
            ref: new NoteRef('AIPrompts/a.md', 'h'), name: 'a', isIndex: true, type: 'AIPrompt', title: 'A',
            description: 'd', tags: ['t'], properties: { model: 'opus' }, layout,
            blocks: [{ heading: '', description: '', language: 'md', code: 'x', variables: [{ name: 'VK-a', value: '1' }] }],
        };
        const parsed = notes.toParsed(note);
        const model = mapper.fromArtifact(parsed);
        const draft = mapper.toDraft(form(model), parsed);
        assert.strictEqual(draft.layout, layout);
        assert.deepStrictEqual(draft, {
            type: 'AIPrompt', title: 'A', description: 'd', tags: ['t'], properties: { model: 'opus' },
            blocks: note.blocks, layout,
        });
    });

    test('no read => no layout key', () => {
        assert.ok(!('layout' in mapper.toDraft(form())));
    });

    test('empty properties are left out', () => {
        assert.deepStrictEqual(mapper.toDraft(form({ extension: '', env: 'dev' })).properties, { env: 'dev' });
    });

    test('var defaultValue becomes value', () => {
        const draft = mapper.toDraft(form({ blocks: [{ heading: '', description: '', language: '', code: '', vars: [{ name: 'VK-a', defaultValue: 'x' }] }] }));
        assert.deepStrictEqual(draft.blocks[0].variables, [{ name: 'VK-a', value: 'x' }]);
    });

    test('untitled block sent with heading \'\'', () => {
        assert.strictEqual(mapper.toDraft(form()).blocks[0].heading, '');
    });

    test('a draft becomes a whole form prefill; structured values become empty', () => {
        const draft: NoteDraft = {
            type: 'Template', title: '', description: '', tags: ['a'], properties: { extension: 'tsx' },
            blocks: [{ heading: '', description: '', language: 'tsx', code: 'c', variables: [{ name: 'VK-l', value: ['x'] }] }],
        };
        assert.deepStrictEqual(mapper.fromDraft(draft), {
            artifactType: 'Template', title: '', description: '', tags: ['a'],
            extension: 'tsx', target: '', env: '', provider: '', model: '', version: '',
            blocks: [{ heading: '', description: '', language: 'tsx', code: 'c', vars: [{ name: 'VK-l', defaultValue: '' }] }],
        });
    });
});
