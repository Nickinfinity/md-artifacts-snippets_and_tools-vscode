import type { ArtifactGateway, Note } from 'md-artifacts-client-lib-ts/core';
import type { BlockRef } from '../types/delivery.types.js';

/**
 * A note as read now, and where the referenced block is in it.
 *
 * Pattern: DTO
 *
 * @example
 * const { note, index }: LocatedBlock = await locator.find('Snippets/a.md', { kind: 'multi', heading: 'Two' });
 */
export interface LocatedBlock {
    readonly note: Note;
    /** `undefined` without a heading reference, and for a heading that is gone. */
    readonly index: number | undefined;
}

/**
 * Finds the block a reference means, in a fresh read of its note.
 *
 * Pattern: Facade
 *
 * @example
 * const locator = new BlockLocator(client.artifacts);
 */
export class BlockLocator {
    /**
     * @param artifacts - Reads the note.
     * @example
     * new BlockLocator(client.artifacts);
     */
    constructor(private readonly artifacts: ArtifactGateway) {}

    /**
     * Reads the note; of repeated headings the first counts.
     *
     * @param path - Vault-relative POSIX path.
     * @param ref - The block the preview shows.
     * @returns The note and the index.
     * @throws {EngineRequestError} When the read fails; nothing is reported here.
     * @example
     * (await locator.find('Snippets/a.md', { kind: 'multi', heading: 'Two' })).index; // 1
     */
    async find(path: string, ref: BlockRef | undefined): Promise<LocatedBlock> {
        const note = await this.artifacts.read(path);
        const found = ref?.kind === 'multi' ? note.blocks.findIndex(block => block.heading === ref.heading) : -1;
        return { note, index: found < 0 ? undefined : found };
    }
}
