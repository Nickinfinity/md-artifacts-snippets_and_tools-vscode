import type { NoteDraft, NoteProperties } from 'md-artifacts-client-lib-ts/core';
import type { VariableMapper } from '../shared/variable-mapper.js';
import type { ArtifactFormBlock, ArtifactFormModel } from '../types/artifact-form.types.js';
import type { ArtifactType, ParsedArtifactFile } from '../types/parsed-artifact.types.js';

/**
 * The form's model to the write draft and back. The layout of a read note travels as it is, never opened.
 *
 * Pattern: Adapter (Mapper)
 *
 * @example
 * const draft = new FormModelMapper(new VariableMapper()).toDraft(model, parsed);
 */
export class FormModelMapper {
    /**
     * Takes the owner of the variable mapping.
     *
     * @param variables - Maps the variables of the engine.
     * @example
     * new FormModelMapper(new VariableMapper());
     */
    constructor(private readonly variables: VariableMapper) {}

    /**
     * The draft of a save. A save of a read file passes `read`, so that its layout (with it the index
     * flag and the paths) survives.
     *
     * @param form - The form's model.
     * @param read - The read being saved over, if any.
     * @returns Draft for `artifacts.create` / `artifacts.update`.
     * @example
     * mapper.toDraft(model).blocks[0].variables;
     */
    toDraft(form: ArtifactFormModel, read?: Pick<ParsedArtifactFile, 'layout'>): NoteDraft {
        return {
            type: form.artifactType, title: form.title, description: form.description, tags: form.tags,
            properties: this.properties(form),
            blocks: form.blocks.map(({ heading, description, language, code, vars }) => ({
                heading, description, language, code,
                variables: vars.map(v => ({ name: v.name, value: v.defaultValue })),
            })),
            ...(read?.layout === undefined ? {} : { layout: read.layout }),
        };
    }

    /**
     * A draft of the engine (`rendering.draftFrom`) as a form prefill.
     *
     * @param draft - The draft; its shape is guarded by the package.
     * @returns Every field of the form; structured values become `''`.
     * @example
     * mapper.fromDraft(draft).blocks?.[0]?.language;
     */
    fromDraft(draft: NoteDraft): Partial<ArtifactFormModel> {
        return {
            artifactType: draft.type as ArtifactType, // a name of the engine's catalog, held equal to ours by the handshake
            title: draft.title, description: draft.description, tags: [...draft.tags],
            extension: this.text(draft.properties, 'extension'), target: this.text(draft.properties, 'target'),
            env: this.text(draft.properties, 'env'), provider: this.text(draft.properties, 'provider'),
            model: this.text(draft.properties, 'model'), version: this.text(draft.properties, 'version'),
            blocks: draft.blocks.map(({ heading, description, language, code, variables }) => ({
                heading, description, language, code,
                vars: this.variables.toParsed(variables),
            })),
        };
    }

    /**
     * A full prefill from a parsed file, to open the form in **edit** mode. Every field the save
     * writes is carried back; a file without blocks gives one block with an empty heading.
     *
     * @param parsed - The file.
     * @returns A prefill with the file's current content.
     * @example
     * mapper.fromArtifact(parsed).title;
     */
    fromArtifact(parsed: ParsedArtifactFile): Partial<ArtifactFormModel> {
        const fm = parsed.frontmatter;
        return {
            artifactType: fm.artifactType,
            title: fm.title ?? '', description: fm.description ?? '', tags: fm.tags ?? [],
            extension: fm.extension, target: fm.target,
            env: fm.env, // never rendered; without it a save would drop the file's `env`
            provider: fm.provider, model: fm.model, version: fm.version,
            blocks: this.formBlocks(parsed),
        };
    }

    /**
     * The form's blocks of a parsed file.
     *
     * @param parsed - The file.
     * @returns At least one block.
     * @example
     * this.formBlocks(parsed).length;
     */
    private formBlocks(parsed: ParsedArtifactFile): ArtifactFormBlock[] {
        const language = parsed.frontmatter.language ?? '';
        if (parsed.blocks.length === 0) {
            return [{ heading: '', description: '', language, code: parsed.code, vars: parsed.vars }];
        }
        return parsed.blocks.map(({ heading, description, fenceLang, code, vars }) =>
            ({ heading, description, language: fenceLang ?? language, code, vars }));
    }

    /**
     * The fields only some types have. An empty one is left out.
     *
     * @param form - The form's model.
     * @returns The properties of the draft.
     * @example
     * this.properties(form); // { extension: 'tsx' }
     */
    private properties({ extension, target, env, provider, model, version }: ArtifactFormModel): NoteProperties {
        return Object.fromEntries(Object.entries({ extension, target, env, provider, model, version })
            .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== ''));
    }

    /**
     * One property as a text.
     *
     * @param properties - Properties of a draft.
     * @param name - The field.
     * @returns Its text; `''` when absent or a list.
     * @example
     * this.text({ env: 'dev' }, 'env'); // 'dev'
     */
    private text(properties: NoteProperties, name: string): string {
        const value = properties[name];
        return typeof value === 'string' ? value : '';
    }
}
