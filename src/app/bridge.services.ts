import { EngineRequestError, VaultPath } from 'md-artifacts-client-lib-ts/core';
import { Html, type WebviewMessage } from 'md-artifacts-client-lib-ts/vscode';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { DestinationPicker } from '../delivery/destination-picker.js';
import { FolderBrowser } from '../delivery/folder-browser.js';
import { KindPresenter } from '../kinds/kind-presenter.js';
import { FormModelMapper } from '../notes/form-model-mapper.js';
import { NoteMapper } from '../notes/note-mapper.js';
import { VsChoicePrompt } from '../ports/choice-prompt.js';
import { VsCommandRunner } from '../ports/command-runner.js';
import { VsInputPrompt } from '../ports/input-prompt.js';
import { CodeBlockView } from '../preview/code-block-view.js';
import { EmptyPreviewView } from '../preview/empty-preview-view.js';
import { MultiBlockPreviewView } from '../preview/multi-block-preview-view.js';
import { PreviewTarget } from '../preview/preview-target.js';
import { PreviewView } from '../preview/preview-view.js';
import { PreviewWidth } from '../preview/preview-width.js';
import { SettingsStore } from '../settings/settings-store.js';
import { CodeHighlighter } from '../shared/code-highlighter.js';
import { PaneFocus } from '../shared/pane-focus.js';
import { PaneLayout } from '../shared/pane-layout.js';
import { PaneWidthController } from '../shared/pane-width-controller.js';
import { ReorderButtonsView } from '../shared/reorder-buttons-view.js';
import { ScratchFiles } from '../shared/scratch-files.js';
import { TagsFieldView } from '../shared/tags-field-view.js';
import { VariableMapper } from '../shared/variable-mapper.js';
import { ARTIFACTS } from '../types/constants.js';
import { VarSetMapper } from '../variables/var-set-mapper.js';

/**
 * Scaffolding (D-48): today's function names over the objects that need no engine, so they work
 * without a connected app. `bridge.ts` holds the names that do need one. Every wave takes names
 * out; H11.1 deletes the file. No new code may import it.
 */

// ── The objects ─────────────────────────────────────────────────────────────

const layout = new PaneLayout();
/** Rules of the artifact types; `SnippetsApp` hands the same object to its classes. */
export const kinds = new KindPresenter(ARTIFACTS);
/** How a variable of the engine becomes one of the screens. */
export const variableMapper = new VariableMapper();
/** Shapes of a Variables file. */
export const varSets = new VarSetMapper(variableMapper);
/** The form's model to a write draft and back. */
export const forms = new FormModelMapper(variableMapper);
/** The settings section. */
export const settings = new SettingsStore(layout, vscode.workspace);
/** The one open preview: a second object would break *Apply to preview*. */
export const previewTarget = new PreviewTarget();
const commands = new VsCommandRunner(vscode.commands);
/** Lends the focus to the side bar for a resize; `SnippetsApp` names the tree that takes it. */
export const paneFocus = new PaneFocus(commands);
const folders = new FolderBrowser(vscode.window, new VsInputPrompt(vscode.window), vscode.workspace.fs);
/** Where a workspace file goes; `SnippetsApp` hands the same object to `CreateFile`. */
export const destinations = new DestinationPicker(folders, new VsChoicePrompt(vscode.window), vscode.workspace);

const html = new Html();
const highlighter = new CodeHighlighter(html);
/** Parts of the forms and of the preview. */
export const codeBlockView = new CodeBlockView(html, highlighter);
export const tagsFieldView = new TagsFieldView(html);
export const reorderButtonsView = new ReorderButtonsView(html);
/** The three pages of the preview. */
export const previewView = new PreviewView(html, kinds, highlighter, codeBlockView);
export const multiBlockPreviewView = new MultiBlockPreviewView(html, highlighter);
export const emptyPreviewView = new EmptyPreviewView(html);

// ── Artifact types ──────────────────────────────────────────────────────────

export const getEntry = kinds.getEntry.bind(kinds);
export const getLanguageMode = kinds.getLanguageMode.bind(kinds);
export const getDefaultLanguage = kinds.getDefaultLanguage.bind(kinds);
export const getTypeSingular = kinds.getTypeSingular.bind(kinds);
export const canMultiBlock = kinds.canMultiBlock.bind(kinds);
export const getAllTypes = kinds.getAllTypes.bind(kinds);
export const getCreateFormTypes = kinds.getCreateFormTypes.bind(kinds);
export const writesWholeFile = kinds.writesWholeFile.bind(kinds);
export const insertTarget = kinds.insertTarget.bind(kinds);
export const isTerminalOnly = kinds.isTerminalOnly.bind(kinds);
export const opensForEdit = kinds.opensForEdit.bind(kinds);
export const getBrowseTypes = kinds.getBrowseTypes.bind(kinds);
export const forcesSingleBlock = kinds.forcesSingleBlock.bind(kinds);
export const getTypeForDir = kinds.getTypeForDir.bind(kinds);
export const getCreateTypesForSurface = kinds.getCreateTypesForSurface.bind(kinds);
export const getIndexCapableTypes = kinds.getIndexCapableTypes.bind(kinds);

// ── Variables files and forms ───────────────────────────────────────────────

export type { VarsFileShape } from '../variables/var-set-mapper.js';
export const getVarsFileShape = varSets.shapeOf.bind(varSets);
export const extractSubSets = varSets.extractSubSets.bind(varSets);
export const subSetLabel = varSets.subSetLabel.bind(varSets);
export const variablesFileToEditPayload = varSets.variablesFileToEditPayload.bind(varSets);
export const editPayloadToModel = varSets.editPayloadToModel.bind(varSets);
export const blockAsArtifact = NoteMapper.blockAsArtifact;
export const artifactToFormModel = forms.fromArtifact.bind(forms);

// ── Code and pane ───────────────────────────────────────────────────────────

export const extractVars = highlighter.extractVars.bind(highlighter);
export const labelForVar = highlighter.label.bind(highlighter);
export { MAX_VARS_HEIGHT_FRACTION, MIN_VARS_HEIGHT_FRACTION } from '../shared/pane-layout.js';

/**
 * The pane measures of one preview.
 *
 * @param post - Sends a message to the page.
 * @returns A new object.
 * @example
 * const width = createPreviewWidth(msg => { host.post(msg); });
 */
export function createPreviewWidth(post: (msg: WebviewMessage) => void): PreviewWidth {
	return new PreviewWidth(post, settings, layout, measure =>
		new PaneWidthController(commands, paneFocus, layout, settings.previewWidthSteps(), measure));
}

// ── Settings ────────────────────────────────────────────────────────────────

export const getPreviewWidthSteps = settings.previewWidthSteps.bind(settings);
export const getVariablesHeightFraction = settings.variablesHeightFraction.bind(settings);
export const setMainPaneSetting = settings.set.bind(settings);
export const resetMainPaneSettings = settings.reset.bind(settings);

// ── Open preview ────────────────────────────────────────────────────────────

export const setPreviewTarget = previewTarget.set.bind(previewTarget);
export const getPreviewTarget = previewTarget.get.bind(previewTarget);

// ── Folders and values ──────────────────────────────────────────────────────

export const pickDestFolder = folders.browse.bind(folders);
export const isWithinRoot = FolderBrowser.isWithinRoot.bind(FolderBrowser);
export const runCommonChecks = FolderBrowser.checkCommonName.bind(FolderBrowser);
export const resolveDestination = destinations.resolve.bind(destinations);
export const chooseStepDestination = destinations.choose.bind(destinations);
export { VariablesSnapshot } from '../delivery/variables-snapshot.js';

// ── Paths ───────────────────────────────────────────────────────────────────
// Kept as they were until their last callers become classes (T7.1, T8.2, W10): `VaultPath.fromRelative`
// refuses a backslash in a name, and one such file would empty the whole list of the picker.

/**
 * A path on disk relative to a root, in POSIX form.
 *
 * @param absPath - Absolute path.
 * @param root - Absolute vault or workspace root.
 * @returns The relative path, or `undefined` for the root itself and for anything outside it.
 * @example
 * toVaultPath('/v/Snippets/a.md', '/v'); // 'Snippets/a.md'
 */
export function toVaultPath(absPath: string, root: string): string | undefined {
	if (!VaultPath.isWithin(root, absPath)) { return undefined; }
	const rel = path.relative(path.resolve(root), path.resolve(absPath));
	return rel === '' ? undefined : rel.split(path.sep).join('/');
}

/**
 * The absolute path of an untrusted relative one. It rejects, never sanitises.
 *
 * @param rel - Relative POSIX path from the engine.
 * @param root - Absolute vault or workspace root.
 * @returns The absolute path inside the root.
 * @throws EngineRequestError `client.protocol` for a path that leaves the root or is not in normal form.
 * @example
 * resolveInVault('Snippets/a.md', '/v'); // '/v/Snippets/a.md'
 */
export function resolveInVault(rel: string, root: string): string {
	const abs = path.resolve(root, ...rel.split('/'));
	if (toVaultPath(abs, root) !== rel) { throw new EngineRequestError({ code: 'client.protocol', params: { path: rel } }); }
	return abs;
}

// ── Scratch files ───────────────────────────────────────────────────────────

export const slugify = ScratchFiles.slug.bind(ScratchFiles);

/**
 * The scratch files below one storage folder of the extension.
 *
 * @param storage - The storage folder.
 * @returns Creates, removes and sweeps files there.
 * @example
 * await scratchFiles(storageUri).sweep('blockEdit');
 */
export function scratchFiles(storage: vscode.Uri): ScratchFiles {
	return new ScratchFiles(storage, vscode.workspace.fs);
}
