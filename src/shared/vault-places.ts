import { EngineRequestError, VaultPath, type LogSink, type SessionVault } from 'md-artifacts-client-lib-ts/core';

/**
 * Turns vault-relative paths into places on disk. Of a list, a refused row is skipped and logged,
 * so one bad entry does not empty it.
 *
 * Pattern: Facade
 *
 * @example
 * const places = new VaultPlaces(session, log);
 */
export class VaultPlaces {
    /**
     * @param vault - The vault in use.
     * @param log - Where a refused row is told.
     * @example
     * new VaultPlaces(new SessionVault(), { write: line => console.log(line) });
     */
    constructor(private readonly vault: SessionVault, private readonly log: LogSink) {}

    /**
     * The place of one path.
     *
     * @param path - Vault-relative POSIX path, untrusted.
     * @returns The place inside the vault.
     * @throws {EngineRequestError} `vault.not_selected` without a vault, `client.protocol` for a refused path.
     * @example
     * places.place('Snippets/a.md').absolute;
     */
    place(path: string): VaultPath {
        const root = this.vault.path;
        if (root === undefined) {
            throw new EngineRequestError({ code: 'vault.not_selected', params: {} });
        }
        return VaultPath.fromRelative(path, root);
    }

    /**
     * The places of a list.
     *
     * @param rows - Entries of the engine; each `path` is untrusted.
     * @returns The rows whose path is inside the vault, with their place; `[]` without a vault.
     * @example
     * places.places(await client.artifacts.list(folder));
     */
    places<Row extends { readonly path: string }>(rows: readonly Row[]): readonly { readonly row: Row; readonly place: VaultPath }[] {
        if (this.vault.path === undefined) { return []; }
        return rows.flatMap(row => {
            try {
                return [{ row, place: this.place(row.path) }];
            } catch (error) {
                if (!(error instanceof EngineRequestError)) { throw error; }
                // Quoted: a file name can hold a line break.
                this.log.write(`skipped a vault entry with a refused path: ${JSON.stringify(error.param('path'))}`);
                return [];
            }
        });
    }
}
