import * as vscode from 'vscode';
import type { BlockRef } from '../../../types/delivery.types.js';
import { EngineRequestError } from 'md-artifacts-client-lib-ts/core';
import { Html } from 'md-artifacts-client-lib-ts/vscode';
import { getEngine, handleWriteError, updateNote } from '../../../app/bridge.js';
import { artifactToFormModel } from '../../../app/bridge.services.js';
import type { ArtifactFormModel } from '../../../types/artifact-form.types.js';
import { out } from './shared.js';
import { rereadBlock } from './preview.reread.js';
import type { ParsedArtifactFile, ParsedBlock } from '../../../types/parsed-artifact.types.js';

const html = new Html();

/**
 * Wraps popup body content in a complete HTML document that loads the shared stylesheet.
 *
 * @param body      - Inner HTML to place inside `<body>`.
 * @param cssUri    - Webview URI for the shared stylesheet.
 * @param cspSource - Webview CSP source token; falls back to `'unsafe-inline'` before
 *                    the panel is created (e.g. for the initial empty-state render).
 * @returns Complete HTML document string.
 *
 * @example
 * return popupShell('<p>Hello</p>', cssUri, cspSource);
 */
export function popupShell(body: string, cssUri: string | string[], cspSource = "'unsafe-inline'"): string {
    const linkTag = html.styleLinks([cssUri].flat());
    return /* html */`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource};">
${linkTag}
</head>
<body class="popup-body">${body}</body>
</html>`;
}

/**
 * Adapts a `ParsedBlock` into a minimal `ParsedArtifactFile` so it can be passed
 * to preview/insert helpers without changes.
 *
 * Inherits `frontmatter`, `filePath`, `fileName`, and `relativePath` from the
 * parent artifact; overrides `title`, `description`, `language`, `code`, `vars`,
 * and clears `blocks` (blocks never nest).
 *
 * @param block  - The block to adapt.
 * @param parent - The artifact the block belongs to.
 * @returns A `ParsedArtifactFile`-shaped object for the block.
 *
 * @example
 * const adapted = blockAsArtifact(item.block, currentArtifact);
 */
export function blockAsArtifact(block: ParsedBlock, parent: ParsedArtifactFile): ParsedArtifactFile {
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
 * Answers whether there is an editor tab open to insert into.
 *
 * `visibleTextEditors`, deliberately **not** `activeTextEditor`: the latter is
 * focus-sensitive and goes `undefined` whenever a webview takes focus, so a
 * button gated on it would vanish exactly while the user is working in the
 * preview pane. "A tab is open" is the question Insert actually depends on,
 * and it is focus-independent.
 *
 * @returns `true` when at least one text editor is visible in the workbench.
 *
 * @example
 * hasVisibleEditor(); // → false in an empty workbench, true with any file open
 */
export function hasVisibleEditor(): boolean {
    return vscode.window.visibleTextEditors.length > 0;
}

/**
 * THE block-code persist path: `artifact.patch` under the hash of the read being previewed; a flagged
 * file (`not_serializable{flagged}`) falls back to `artifact.update` from a fresh read, one block swapped.
 * Conflict ⇒ modal, other errors ⇒ toast; both give `undefined`.
 *
 * @param opts - Previewed `artifact` (needs engine meta), `blockRef`, `newCode`, `onReload` for the modal.
 * @returns `file` = whole re-read, `current` = what the preview shows; `undefined` if nothing was written.
 * @example
 * const r = await persistBlockCode({ artifact, blockRef, newCode });
 */
export async function persistBlockCode(opts: {
    artifact: ParsedArtifactFile; blockRef: BlockRef; newCode: string; onReload?: () => unknown;
}): Promise<{ file: ParsedArtifactFile; current: ParsedArtifactFile } | undefined> {
    const { ref } = opts.artifact;
    if (!ref) { out.appendLine('[persistBlockCode] artifact carries no engine hash'); return undefined; }
    const { path, hash: expectedHash } = ref, { blockRef, newCode: code, onReload } = opts;
    try {
        const before = await rereadBlock(path, blockRef);
        if (!before) { out.appendLine('[persistBlockCode] block not found'); return undefined; }
        const loc = blockRef.kind === 'single' ? {} : { block: before.index, heading: blockRef.heading };
        try {
            await getEngine().request('artifact.patch', { path, expectedHash, edit: { field: 'code', ...loc, code } });
        } catch (e) {
            if (!(e instanceof EngineRequestError) || e.data.code !== 'artifact.not_serializable' || e.data.params['reason'] !== 'flagged') { throw e; }
            const form = artifactToFormModel(before.file);
            const blocks = (form.blocks ?? []).map((b, i) => (i === before.index ? { ...b, code } : b));
            const model = { ...form, blocks } as ArtifactFormModel; // narrowing: artifactToFormModel fills every field the model needs
            if (!await updateNote({ ref, layout: before.file.layout }, model, { onReload })) { return undefined; }
        }
        const after = await rereadBlock(path, blockRef);
        return after && { file: after.file, current: after.current };
    } catch (e) {
        try { await handleWriteError(e, { onReload }); } catch (x) { out.appendLine(`[persistBlockCode] failed: ${(x as Error).message}`); }
        return undefined;
    }
}
