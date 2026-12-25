import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { ArtifactFormModel } from '../types/artifact-form.types.js';

/**
 * Builds a full prefill from an already-parsed artifact, for opening the form
 * in **edit** mode.
 *
 * The inverse of what the form's save path emits: every field the serializer
 * writes is carried back so a round trip through the form is lossless for the
 * fields the form owns. A multi-block file maps one `ParsedBlock` per form
 * block; a single-block file yields exactly one block with an empty heading,
 * which is the shape the engine's writer reads to choose the output form.
 *
 * Pure and `vscode`-free — the caller reads and parses the file.
 *
 * @param parsed - The artifact as the engine's `artifact.read` returned it.
 * @returns A prefill carrying the artifact's current content.
 *
 * @example
 * artifactToFormModel(parsedDemo).title // → 'Demo'  (parsedDemo: an `artifact.read` reply)
 */
export function artifactToFormModel(parsed: ParsedArtifactFile): Partial<ArtifactFormModel> {
    const fm = parsed.frontmatter;
    const blocks = parsed.blocks.length > 0
        ? parsed.blocks.map(b => ({
            heading:     b.heading ?? '',
            description: b.description ?? '',
            language:    b.fenceLang ?? fm.language ?? '',
            code:        b.code ?? '',
            vars:        b.vars ?? [],
        }))
        : [{
            heading:     '',
            description: '',
            language:    fm.language ?? '',
            code:        parsed.code ?? '',
            vars:        parsed.vars ?? [],
        }];

    return {
        artifactType: fm.artifactType,
        title:        fm.title ?? '',
        description:  fm.description ?? '',
        tags:         fm.tags ?? [],
        extension:    fm.extension,
        target:       fm.target,
        // Carried but never rendered: without this line the serializer's `env`
        // emit fix would still never reach an edit save, because the model
        // handed to it would have no `env` to emit.
        env:          fm.env,
        provider:     fm.provider,
        model:        fm.model,
        version:      fm.version,
        blocks,
    };
}
