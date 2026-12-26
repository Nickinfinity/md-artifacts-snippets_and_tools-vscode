import {
    EngineRequestError, type ArtifactGateway, type GuardedWrite, type LogSink, type NoteRef,
} from 'md-artifacts-client-lib-ts/core';
import type { BlockLocator } from '../delivery/block-locator.js';
import type { FormModelMapper } from '../notes/form-model-mapper.js';
import { NoteMapper } from '../notes/note-mapper.js';
import type { ArtifactFormModel } from '../types/artifact-form.types.js';
import type { BlockRef } from '../types/delivery.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';

/**
 * A fresh read shaped for the preview.
 *
 * Pattern: DTO
 *
 * @example
 * const { file, current }: WrittenBlock = await writer.write(edit);
 */
export interface WrittenBlock {
    /** The whole file, as the navigator cache holds it. */
    readonly file: ParsedArtifactFile;
    /** Index of the block; 0 for a single-block reference. */
    readonly index: number;
    /** What the preview shows: the file itself, or the block re-adapted. */
    readonly current: ParsedArtifactFile;
}

/**
 * One edit of the block on screen.
 *
 * Pattern: DTO
 *
 * @example
 * const edit: BlockEdit = { artifact, blockRef: { kind: 'single' }, code: 'ls', reload };
 */
export interface BlockEdit {
    /** The note on screen; its `ref` goes with the write. */
    readonly artifact: ParsedArtifactFile;
    readonly blockRef: BlockRef;
    readonly code: string;
    /** Runs when the user picks Reload after a conflict. */
    readonly reload: () => unknown;
}

/**
 * Writes the code of one block of a note, then reads the note again.
 *
 * Pattern: Facade
 *
 * @example
 * const writer = new BlockWriter(artifacts, locator, log, writes, notes, forms);
 */
export class BlockWriter {
    /**
     * @param artifacts - Writes the note.
     * @param locator - Reads it and finds the block.
     * @param log - Takes what the user is not told.
     * @param writes - Answers a refused write.
     * @param notes - Note to parsed file.
     * @param forms - Parsed file to draft, for a note that cannot be patched.
     * @example
     * new BlockWriter(artifacts, new BlockLocator(artifacts), log, writes, notes, forms);
     */
    constructor(
        private readonly artifacts: ArtifactGateway,
        private readonly locator: BlockLocator,
        private readonly log: LogSink,
        private readonly writes: GuardedWrite,
        private readonly notes: NoteMapper,
        private readonly forms: FormModelMapper,
    ) {}

    /**
     * Patches the block under the hash of the note on screen; a flagged note is updated as a whole,
     * one block swapped. A conflict asks, every other engine error is shown.
     *
     * @param edit - The block, its new code and the reload.
     * @returns The note as written, or `undefined` when the screen has nothing new to show.
     * @example
     * const done = await writer.write({ artifact, blockRef, code: 'ls', reload });
     */
    async write({ artifact, blockRef, code, reload }: BlockEdit): Promise<WrittenBlock | undefined> {
        const { ref } = artifact;
        if (!ref) { this.log.write('[persistBlockCode] artifact carries no engine hash'); return undefined; }
        try {
            const outcome = await this.writes.run(async () => {
                const before = await this.reread(ref.path, blockRef);
                if (!before) { this.log.write('[persistBlockCode] block not found'); return undefined; }
                return await this.send(ref, blockRef, code, before, reload) ? this.reread(ref.path, blockRef) : undefined;
            }, reload);
            return outcome.written ? outcome.value : undefined;
        } catch (e) {
            // `GuardedWrite` rethrows what is no engine error.
            this.log.write(`[persistBlockCode] failed: ${(e as Error).message}`);
            return undefined;
        }
    }

    /**
     * Reads the note again, shaped for the preview.
     *
     * @param path - Vault-relative POSIX path.
     * @param blockRef - The block the preview shows.
     * @returns The fresh read; `undefined` when the heading of a multi block is gone.
     * @throws {EngineRequestError} When the read fails; nothing is reported here.
     * @example
     * await writer.reread('Snippets/a.md', { kind: 'single' });
     */
    async reread(path: string, blockRef: BlockRef): Promise<WrittenBlock | undefined> {
        const { note, index = -1 } = await this.locator.find(path, blockRef);
        const file = this.notes.toParsed(note);
        if (blockRef.kind === 'single') { return { file, index: 0, current: file }; }
        const block = file.blocks[index];
        return block ? { file, index, current: NoteMapper.blockAsArtifact(block, file) } : undefined;
    }

    /**
     * Sends the patch, or the update of a note that only `update` can change. Both carry the `ref`
     * of the screen: with the hash of the fresh read, a change made outside would be overwritten.
     *
     * @param ref - The note on screen.
     * @param blockRef - The block.
     * @param code - Its new code.
     * @param before - The fresh read: index of the block, the other blocks and the layout.
     * @param reload - Shows the file as it is now, after a conflict of the update.
     * @returns `false` when the update was refused and the user was told.
     * @throws {EngineRequestError} When the engine refuses the patch, or the reload fails.
     * @example
     * await this.send(ref, blockRef, code, before, reload);
     */
    private async send(ref: NoteRef, blockRef: BlockRef, code: string, before: WrittenBlock, reload: () => unknown): Promise<boolean> {
        const block = blockRef.kind === 'multi' ? { index: before.index, heading: blockRef.heading } : undefined;
        try {
            await this.artifacts.patchCode(ref, code, block);
            return true;
        } catch (e) {
            if (!(e instanceof EngineRequestError) || e.data.code !== 'artifact.not_serializable' || e.param('reason') !== 'flagged') { throw e; }
            const form = this.forms.fromArtifact(before.file);
            const blocks = (form.blocks ?? []).map((b, i) => (i === before.index ? { ...b, code } : b));
            const model = { ...form, blocks } as ArtifactFormModel; // narrowing: fromArtifact fills every field the model needs
            // A write of its own: a reload that fails here is an engine error for the outer one, which reports it.
            return (await this.writes.run(() => this.artifacts.update(ref, this.forms.toDraft(model, before.file)), reload)).written;
        }
    }
}
