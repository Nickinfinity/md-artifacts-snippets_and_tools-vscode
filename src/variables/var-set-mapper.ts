import type { VaultPath } from 'md-artifacts-client-lib-ts/core';
import type { VariablesFile } from 'md-artifacts-client-lib-ts/features/variables';
import type { VariableMapper } from '../shared/variable-mapper.js';
import type { ArtifactFormModel } from '../types/artifact-form.types.js';
import type { ParsedArtifactFile, ParsedVar } from '../types/parsed-artifact.types.js';
import type { VarSubSet, VarsEditPayload } from '../types/varset.types.js';

/**
 * The three shapes of a Variables file, read from its structure: `blank` (no variables, no `## `
 * sub-sets), `flat` (variables, no sub-sets), `sets` (one or more `## ` sub-sets). A flat file
 * without variables writes no fence, so it is `blank`.
 *
 * @example
 * const shape: VarsFileShape = 'flat';
 */
export type VarsFileShape = 'blank' | 'flat' | 'sets';

/**
 * Maps a Variables file between its listed, parsed, sub-set and edit-form shapes.
 *
 * Pattern: Adapter (Mapper)
 *
 * @example
 * const mapper = new VarSetMapper(new VariableMapper());
 */
export class VarSetMapper {
    /**
     * Takes the owner of the variable mapping.
     *
     * @param variables - Maps the variables of the engine.
     * @example
     * new VarSetMapper(new VariableMapper());
     */
    constructor(private readonly variables: VariableMapper) {}

    /**
     * A listed file as a parsed file. An empty title, description or tag list leaves its key out;
     * a structured value becomes the empty text (VSX-268).
     *
     * @param row - One entry of the listing (untrusted texts).
     * @param place - Its checked place in the vault.
     * @returns The parsed file.
     * @example
     * mapper.toParsed(row, VaultPath.fromRelative(row.path, '/v')).filePath;
     */
    toParsed(row: VariablesFile, place: VaultPath): ParsedArtifactFile & { readonly relPath: string } {
        return {
            filePath: place.absolute, fileName: row.name, relativePath: place.relative.slice(place.relative.indexOf('/') + 1),
            frontmatter: {
                artifactType: 'Variables',
                ...(row.title === '' ? {} : { title: row.title }),
                ...(row.description === '' ? {} : { description: row.description }),
                ...(row.tags.length === 0 ? {} : { tags: [...row.tags] }),
            },
            code: '',
            vars: row.hasSets ? [] : this.variables.toParsed(row.sets[0]?.variables ?? []),
            blocks: row.hasSets ? row.sets.map(set => ({
                heading: set.heading, description: set.description, code: '', fenceLang: 'yaml VKs', vars: this.variables.toParsed(set.variables),
            })) : [],
            relPath: place.relative,
        };
    }

    /**
     * Classifies a parsed Variables file.
     *
     * @param file - Its blocks and top-level variables.
     * @returns See {@link VarsFileShape}.
     * @example
     * mapper.shapeOf({ blocks: [], vars: [] }); // 'blank'
     */
    shapeOf(file: { readonly blocks: readonly unknown[]; readonly vars: readonly unknown[] }): VarsFileShape {
        if (file.blocks.length > 0) { return 'sets'; }
        return file.vars.length > 0 ? 'flat' : 'blank';
    }

    /**
     * The sub-sets of a file: one per `## ` block, or one for the top-level variables, headed by
     * the title or the file name. A sub-set without variables is left out unless asked for: applying
     * needs variables, but the pane shows a new sub-set at once.
     *
     * @param artifact - Parsed Variables file.
     * @param opts - `includeEmpty`: keep `## ` sub-sets without variables.
     * @returns The sub-sets in file order; `[]` when none qualifies.
     * @example
     * mapper.extractSubSets(file, { includeEmpty: true });
     */
    extractSubSets(artifact: ParsedArtifactFile, opts: { includeEmpty?: boolean } = {}): VarSubSet[] {
        if (artifact.blocks.length > 0) {
            return artifact.blocks
                .filter(b => opts.includeEmpty || b.vars.length > 0)
                .map(b => ({ heading: b.heading, vars: b.vars, sourceFile: artifact }));
        }
        if (artifact.vars.length === 0) { return []; }
        const heading = artifact.frontmatter.title || artifact.fileName;
        return [{ heading, vars: artifact.vars, sourceFile: artifact }];
    }

    /**
     * Name of a sub-set where it stands alone: its heading, or the file's title or name.
     *
     * @param subSet - A sub-set of {@link extractSubSets}.
     * @returns A non-empty label whenever the file has a title or a name.
     * @example
     * mapper.subSetLabel({ heading: '', vars: [], sourceFile }); // the title
     */
    subSetLabel(subSet: VarSubSet): string {
        return subSet.heading || subSet.sourceFile.frontmatter.title || subSet.sourceFile.fileName;
    }

    /**
     * The file as the edit form's payload. A file without headings gives one entry with heading
     * `''`, never a made-up one, so a Save adds no `## ` line. `env` is carried through unrendered.
     *
     * @param file - Parsed Variables file.
     * @returns The payload.
     * @example
     * mapper.variablesFileToEditPayload(file).subSets[0].heading;
     */
    variablesFileToEditPayload(file: ParsedArtifactFile): VarsEditPayload {
        const fm = file.frontmatter;
        const pairs = (vars: ParsedVar[]): [string, string][] => vars.map(v => [v.name, v.defaultValue]);
        return {
            title: fm.title ?? '',
            description: fm.description ?? '',
            tags: fm.tags ?? [],
            env: fm.env,
            subSets: file.blocks.length > 0
                ? file.blocks.map(b => ({ heading: b.heading, description: b.description, pairs: pairs(b.vars) }))
                : [{ heading: '', pairs: pairs(file.vars) }],
        };
    }

    /**
     * The edited payload as the form model. `original` supplies what the form never renders (`env`).
     *
     * @param payload - What the webview posted back.
     * @param original - The file before editing.
     * @returns The model for the engine's writer.
     * @example
     * mapper.editPayloadToModel(payload, original).artifactType; // 'Variables'
     */
    editPayloadToModel(payload: VarsEditPayload, original: ParsedArtifactFile): ArtifactFormModel {
        return {
            artifactType: 'Variables',
            title: payload.title,
            description: payload.description,
            tags: payload.tags,
            env: payload.env ?? original.frontmatter.env,
            blocks: payload.subSets.map(s => ({
                heading: s.heading,
                // An untitled block has no `## ` line to hang a description under.
                description: s.heading === '' ? '' : (s.description ?? ''),
                language: '',
                code: '',
                vars: s.pairs.map(([name, defaultValue]) => ({ name, defaultValue })),
            })),
        };
    }
}
