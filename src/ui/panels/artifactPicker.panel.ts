/**
 * Re-export shim for back-compatibility with `commands/insert.command.ts`.
 *
 * The implementation lives under `./artifactPicker/` (`navigator.ts` browses,
 * `preview.ts` controls the open preview) and in the classes of `src/preview/`.
 */
export { openArtifactPicker } from './artifactPicker/navigator.js';
