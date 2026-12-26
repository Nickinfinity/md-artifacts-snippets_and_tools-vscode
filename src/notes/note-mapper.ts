import type { Note, NoteBlock, NoteLayout, NoteRef } from 'md-artifacts-client-lib-ts/core';
import type { VariableMapper } from '../shared/variable-mapper.js';
import type { VaultPlaces } from '../shared/vault-places.js';
import type {
    ArtifactType, ParsedArtifactFile, ParsedBlock, ParsedFrontmatter,
} from '../types/parsed-artifact.types.js';

/**
 * A note of the package as the extension's parsed file. The package's gateways have guarded the
 * shape; the path is still untrusted and is contained here, through `VaultPlaces`.
 *
 * Pattern: Adapter (Mapper)
 *
 * @example
 * const parsed = new NoteMapper(places, variables).toParsed(await artifacts.read('Snippets/a.md'));
 */
export class NoteMapper {
    /**
     * @param places - Turns the note's path into a place on disk.
     * @example
     * new NoteMapper(new VaultPlaces(session, log), new VariableMapper());
     */
    constructor(private readonly places: VaultPlaces, private readonly variables: VariableMapper) {}

    /**
     * Maps one note. A single block without a heading is a file without blocks; with headings the
     * top-level code and variables are those of the first block. Empty texts leave their key out.
     *
     * @param note - A read note.
     * @returns The parsed file, with the note's `ref` and `layout` as they are.
     * @throws {EngineRequestError} `client.protocol` for a path outside the vault, `vault.not_selected` without one.
     * @example
     * mapper.toParsed(note).relativePath; // 'sub/a.md' for 'Snippets/sub/a.md'
     */
    toParsed(note: Note): ParsedArtifactFile & { readonly ref: NoteRef; readonly layout: NoteLayout } {
        const { relative, absolute } = this.places.place(note.ref.path);
        const [first] = note.blocks;
        const headed = note.blocks.length > 1 || first.heading !== '';
        return {
            filePath: absolute, fileName: note.name, relativePath: relative.slice(relative.indexOf('/') + 1),
            frontmatter: this.frontmatter(note), code: first.code, vars: this.variables.toParsed(first.variables),
            blocks: headed ? note.blocks.map(block => this.block(block)) : [],
            ref: note.ref, layout: note.layout,
        };
    }

    /**
     * One block as a file of its own, for the preview and the delivery.
     *
     * @param block - The block.
     * @param parent - The file it belongs to.
     * @returns The parent with the block's title, description, language, code and variables; no blocks.
     * @example
     * NoteMapper.blockAsArtifact(file.blocks[0], file).frontmatter.title; // the heading
     */
    static blockAsArtifact(block: ParsedBlock, parent: ParsedArtifactFile): ParsedArtifactFile {
        return {
            ...parent,
            frontmatter: {
                ...parent.frontmatter,
                title:       block.heading,
                description: block.description || undefined,
                language:    block.fenceLang ?? parent.frontmatter.language,
            },
            code:   block.code,
            vars:   block.vars,
            blocks: [],
        };
    }

    /**
     * The frontmatter of a note; its `language` is that of the first block.
     *
     * @param note - The note.
     * @returns Frontmatter without keys for empty texts.
     * @example
     * this.frontmatter(note).title;
     */
    private frontmatter(note: Note): ParsedFrontmatter {
        const { type, title, description, tags, properties, isIndex, blocks: [{ language }] } = note;
        return {
            ...Object.fromEntries(Object.entries(properties).filter(([, value]) => value !== '')),
            // The engine names the type from its own catalog; the handshake holds that equal to ours.
            artifactType: type as ArtifactType,
            ...(title === '' ? {} : { title }),
            ...(description === '' ? {} : { description }),
            ...(language === '' ? {} : { language }),
            ...(tags.length === 0 ? {} : { tags: [...tags] }),
            ...(isIndex ? { index: true } : {}),
        };
    }

    /**
     * One headed block.
     *
     * @param block - The block of the note.
     * @returns The parsed block; no `fenceLang` without a language.
     * @example
     * note.blocks.map(block => this.block(block));
     */
    private block({ heading, description, code, language, variables }: NoteBlock): ParsedBlock {
        return { heading, description, code, ...(language === '' ? {} : { fenceLang: language }), vars: this.variables.toParsed(variables) };
    }
}
