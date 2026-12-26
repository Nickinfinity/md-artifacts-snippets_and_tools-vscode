import { EngineRequestError, VaultPath, type ErrorReporter, type GuardedWrite } from 'md-artifacts-client-lib-ts/core';
import type { FileTarget, RenderGateway } from 'md-artifacts-client-lib-ts/features/rendering';
import type { Notifier } from 'md-artifacts-client-lib-ts/vscode';
import * as vscode from 'vscode';
import type { CollisionPrompt } from '../ports/collision-prompt.js';
import type { DocumentOpener } from '../ports/document-opener.js';
import type { InputPrompt } from '../ports/input-prompt.js';
import type { BlockRef } from '../types/delivery.types.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { BlockLocator } from './block-locator.js';
import type { DestinationPicker } from './destination-picker.js';
import type { OutputFileName } from './output-file-name.js';

/**
 * How a Create File ended. `error` means that the user was told, or that there was nothing to write.
 *
 * Pattern: DTO
 *
 * @example
 * const result: CreateFileResult = { kind: 'written', filePath: '/w/a.ts' };
 */
export type CreateFileResult =
    | { readonly kind: 'written'; readonly filePath: string }
    | { readonly kind: 'cancelled' }
    | { readonly kind: 'error' };

/**
 * One file to create.
 *
 * Pattern: DTO
 *
 * @example
 * const request: CreateFileRequest = { note, code: note.code, values: {}, destUri, openAfterWrite: true };
 */
export interface CreateFileRequest {
    /** The note as read; without `ref` there is nothing to render. */
    readonly note: ParsedArtifactFile;
    /** The code of the preview; an edit that is not saved refuses the write. */
    readonly code: string;
    /** The values, defaults included. */
    readonly values: Readonly<Record<string, string>>;
    /** A destination already chosen (a batch); else it is resolved from `destUri`. */
    readonly destDir?: vscode.Uri;
    /** The clicked place. */
    readonly destUri: vscode.Uri | undefined;
    readonly openAfterWrite: boolean;
    /** The block the preview shows. */
    readonly block?: BlockRef;
}

/**
 * What a `CreateFile` works with.
 *
 * Pattern: DTO
 *
 * @example
 * const parts: CreateFileParts = { rendering, writes, blocks, errors, notifier, destinations, names, input, collisions, documents };
 */
export interface CreateFileParts {
    readonly rendering: RenderGateway;
    readonly writes: GuardedWrite;
    readonly blocks: BlockLocator;
    readonly errors: ErrorReporter;
    readonly notifier: Notifier;
    readonly destinations: Pick<DestinationPicker, 'resolve' | 'workspaceOf'>;
    readonly names: Pick<OutputFileName, 'propose'>;
    readonly input: InputPrompt;
    readonly collisions: CollisionPrompt;
    readonly documents: DocumentOpener;
}

/** The part of a write that the name question does not change. */
type Folder = Pick<FileTarget, 'workspaceRoot' | 'folder'>;

/**
 * Writes a workspace file through the engine and says how it ended. The engine renders the vault
 * note and owns naming and containment; this class asks the questions and checks that the chosen
 * folder and the written path stay inside the workspace.
 *
 * Pattern: Command
 *
 * @example
 * const create = new CreateFile(parts);
 */
export class CreateFile {
    /**
     * @param parts - The collaborators.
     * @example
     * new CreateFile(parts);
     */
    constructor(private readonly parts: CreateFileParts) {}

    /**
     * Staged-edit check, destination, name question, block, write; then opens the file if asked.
     *
     * @param request - What to create.
     * @returns The written path, `cancelled`, or `error`.
     * @throws What is no engine error.
     * @example
     * const result = await create.run(request);
     */
    async run(request: CreateFileRequest): Promise<CreateFileResult> {
        const { note, values } = request;
        const { ref } = note;
        if (!ref) { return { kind: 'error' }; }
        // The engine renders the vault note, so a staged edit would be dropped without a word.
        if (request.code !== note.code) {
            return this.refuse(vscode.l10n.t('MD Artifacts: Overwrite your edit first, then Create File.'));
        }

        const destDir = request.destDir ?? await this.parts.destinations.resolve(request.destUri);
        if (!destDir) { return { kind: 'cancelled' }; }
        const workspaceRoot = this.parts.destinations.workspaceOf(destDir)?.fsPath;
        const folder = workspaceRoot === undefined ? undefined : this.folderIn(destDir.fsPath, workspaceRoot);
        if (workspaceRoot === undefined || folder === undefined) {
            return this.refuse(vscode.l10n.t('MD Artifacts: Destination is not inside an open workspace folder.'));
        }

        let proposed: string;
        try {
            proposed = this.parts.names.propose(note);
        } catch (e) {
            if (!(e instanceof Error)) { throw e; }
            return this.refuse(vscode.l10n.t('MD Artifacts: {0}', e.message));
        }
        const fileName = await this.askName(proposed);
        if (fileName === undefined) { return { kind: 'cancelled' }; }

        let block: number | undefined;
        try {
            block = request.block?.kind === 'multi' ? (await this.parts.blocks.find(ref.path, request.block)).index : undefined;
        } catch (e) {
            this.report(e);
            return { kind: 'cancelled' };
        }

        // The reload does nothing: it makes a `file.conflict` ask.
        const outcome = await this.parts.writes.run(
            () => this.send(ref.path, { workspaceRoot, folder }, fileName, { values, block }),
            () => undefined,
        );
        if (!outcome.written || outcome.value === undefined) { return { kind: 'cancelled' }; }

        let filePath: string;
        try {
            filePath = VaultPath.fromRelative(outcome.value, workspaceRoot).absolute;  // untrusted engine path
        } catch (e) {
            this.report(e);
            return { kind: 'error' };
        }
        if (request.openAfterWrite) { await this.parts.documents.open(vscode.Uri.file(filePath)); }
        return { kind: 'written', filePath };
    }

    /**
     * @param dir - The chosen folder.
     * @param root - Its workspace folder.
     * @returns The POSIX path below the root, `''` for the root itself, `undefined` when it is outside.
     * @example
     * this.folderIn('/w/src', '/w'); // 'src'
     */
    private folderIn(dir: string, root: string): string | undefined {
        return dir === root ? '' : VaultPath.fromAbsolute(dir, root)?.relative;
    }

    /**
     * Asks for the name; no check here, the engine refuses a bad one.
     *
     * @param value - The name in the box.
     * @returns The name, or `undefined` when dismissed.
     * @example
     * await this.askName('Button.tsx');
     */
    private askName(value: string): Promise<string | undefined> {
        return this.parts.input.ask({ prompt: vscode.l10n.t('File name for the new file'), value, ignoreFocusOut: true });
    }

    /**
     * Sends the write until no file is in the way or the user gives up.
     *
     * @param path - The note.
     * @param folder - Where it goes.
     * @param fileName - The first name.
     * @param content - Values and block.
     * @returns The written path below the workspace, or `undefined` when cancelled.
     * @throws Every error but a `file.exists` that names the hash of the file.
     * @example
     * await this.send('Templates/a.md', folder, 'a.ts', { values: {} });
     */
    private async send(
        path: string,
        folder: Folder,
        fileName: string,
        content: Parameters<RenderGateway['writeFile']>[2],
    ): Promise<string | undefined> {
        let name = fileName;
        let replaces: string | undefined;
        for (;;) {
            try {
                return (await this.parts.rendering.writeFile(path, { ...folder, fileName: name, replaces }, content)).path;
            } catch (e) {
                const actual = e instanceof EngineRequestError && e.data.code === 'file.exists' ? e.param('actual') : undefined;
                if (actual === undefined) { throw e; }
                const choice = await this.parts.collisions.ask(name);
                if (choice === 'overwrite') { replaces = actual; continue; }
                if (choice !== 'rename') { return undefined; }
                const renamed = await this.askName(name);
                if (renamed === undefined) { return undefined; }
                name = renamed;
                replaces = undefined;
            }
        }
    }

    /**
     * Shows a refusal of this class; the message may stay open, so it is not awaited.
     *
     * @param message - A localised text.
     * @returns The `error` result.
     * @example
     * return this.refuse(text);
     */
    private refuse(message: string): CreateFileResult {
        void this.parts.notifier.error(message);
        return { kind: 'error' };
    }

    /**
     * @param e - What a call to the engine rejected with.
     * @returns Nothing, once it is reported.
     * @throws The value itself when it is no engine error.
     * @example
     * this.report(e);
     */
    private report(e: unknown): void {
        if (!(e instanceof EngineRequestError)) { throw e; }
        this.parts.errors.report(e);
    }
}
