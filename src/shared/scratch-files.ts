import * as path from 'node:path';
import * as vscode from 'vscode';
import { VaultPath } from 'md-artifacts-client-lib-ts/core';

/**
 * One scratch file to write. `baseName` and `subdir` are untrusted.
 *
 * DTO
 *
 * @example
 * const request: ScratchFileRequest = { subdir: 'blockEdit', baseName: 'My Block', ext: 'ts', content: 'x' };
 */
interface ScratchFileRequest {
    /** Folder under the storage root, never the root itself. */
    readonly subdir: string;
    /** Raw name; slugged, never used as it is. */
    readonly baseName: string;
    /** Extension without the dot. */
    readonly ext: string;
    /** UTF-8 text. */
    readonly content: string;
}

/**
 * Makes and removes the temporary files the user edits with the full editor:
 * `<storage>/<subdir>/<slug>.<ext>`. A name or folder that leaves the storage root is refused,
 * never repaired.
 *
 * Pattern: Factory (of temporary edit files)
 *
 * @example
 * const files = new ScratchFiles(context.globalStorageUri, vscode.workspace.fs);
 */
export class ScratchFiles {
    private static readonly NON_ALNUM = /[^a-z0-9]+/g;
    private static readonly EDGE_DASH = /^-+|-+$/g;

    /**
     * @param storage - Extension storage folder, the trusted root.
     * @param fs - The file system to write through.
     * @example
     * new ScratchFiles(context.globalStorageUri, vscode.workspace.fs);
     */
    constructor(
        private readonly storage: vscode.Uri,
        private readonly fs: Pick<vscode.FileSystem, 'createDirectory' | 'writeFile' | 'delete' | 'readDirectory'>,
    ) {}

    /**
     * Lower-cases a title and joins its `[a-z0-9]` runs with `-`. No transliteration.
     *
     * @param title - Raw title.
     * @returns The slug, `''` when the title has no `[a-z0-9]`.
     * @example
     * ScratchFiles.slug('Hello World!!'); // 'hello-world'
     */
    static slug(title: string): string {
        return title.toLowerCase().replaceAll(ScratchFiles.NON_ALNUM, '-').replaceAll(ScratchFiles.EDGE_DASH, '');
    }

    /**
     * Writes a scratch file, over an older one of the same name.
     *
     * @param request - Folder, raw name, extension and text.
     * @returns The file, or `undefined` when the folder or name is refused; nothing is written then.
     * @example
     * await files.create({ subdir: 'blockEdit', baseName: 'My Block', ext: 'ts', content: 'x' });
     */
    async create(request: ScratchFileRequest): Promise<vscode.Uri | undefined> {
        const dir = this.folder(request.subdir);
        const file = dir && this.file(dir, request.baseName, request.ext);
        if (!dir || !file) { return undefined; }
        await this.fs.createDirectory(dir);
        await this.fs.writeFile(file, new TextEncoder().encode(request.content));
        return file;
    }

    /**
     * Deletes a scratch file; one that is already gone is no error.
     *
     * @param file - A Uri `create` returned.
     * @returns Resolves after the attempt.
     * @example
     * await files.remove(file);
     */
    async remove(file: vscode.Uri): Promise<void> {
        try {
            await this.fs.delete(file);
        } catch {
            /* already gone */
        }
    }

    /**
     * Deletes what a crash left in one scratch folder. A refused or missing folder does nothing.
     *
     * @param subdir - Folder under the storage root.
     * @returns Resolves after the attempts.
     * @example
     * await files.sweep('blockEdit');
     */
    async sweep(subdir: string): Promise<void> {
        const dir = this.folder(subdir);
        if (!dir) { return; }
        try {
            for (const [name] of await this.fs.readDirectory(dir)) {
                await this.remove(vscode.Uri.joinPath(dir, name));
            }
        } catch {
            /* no folder, nothing to sweep */
        }
    }

    /**
     * A folder strictly below the storage root. The root itself is refused: `sweep` would
     * empty the whole storage. Never `Uri.joinPath` here, it walks out with `..`.
     *
     * @param subdir - Untrusted folder.
     * @returns The folder, or `undefined`.
     * @example
     * this.folder('../..'); // undefined
     */
    private folder(subdir: string): vscode.Uri | undefined {
        const root = path.resolve(this.storage.fsPath);
        const dir = path.resolve(root, subdir);
        return dir !== root && VaultPath.isWithin(root, dir) ? vscode.Uri.file(dir) : undefined;
    }

    /**
     * The file for a raw name. The raw name is checked before it is slugged, because slugging
     * turns `../../x` into an innocent `x`; the slugged path is checked again for the extension.
     *
     * @param dir - A folder `folder` accepted.
     * @param baseName - Untrusted name.
     * @param ext - Extension without the dot.
     * @returns The file, or `undefined`.
     * @example
     * this.file(dir, '../../x', 'ts'); // undefined
     */
    private file(dir: vscode.Uri, baseName: string, ext: string): vscode.Uri | undefined {
        const root = this.storage.fsPath;
        if (!VaultPath.isWithin(root, path.resolve(dir.fsPath, baseName))) { return undefined; }
        const slug = ScratchFiles.slug(baseName);
        const file = path.resolve(dir.fsPath, `${slug}.${ext}`);
        const safe = slug !== '' && VaultPath.isWithin(root, file);
        return safe ? vscode.Uri.file(file) : undefined;
    }
}
