import type { RuleViolation } from 'md-artifacts-client-lib-ts/testing';

/** Rule → file → what in it breaks the rule. */
const BY_RULE: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
	'unused-export': {
		// VS Code calls them.
		'extension.ts': ['activate', 'deactivate'],
		// Read by the manifest guards.
		'types/constants.ts': ['VARIABLES_ROW_ACTIONS', 'VARIABLES_INLINE_WHEN'],
		'ui/views/variablesView.provider.ts': ['VARIABLE_CONTEXT_VALUES'],
		// Built before their first user, which is the task named.
		'shared/vault-places.ts': ['VaultPlaces'],  // T3.2
		'ports/command-runner.ts': ['VsCommandRunner'],  // T3.7
		'ports/clipboard.ts': ['VsClipboard'],  // T4.1
		'ports/terminals.ts': ['VsTerminals'],  // T4.2
		'ports/input-prompt.ts': ['VsInputPrompt'],  // T4.3
		'ports/choice-prompt.ts': ['VsChoicePrompt'],  // T4.4
	},
	'module-state': {
		'app/bridge.ts': ['connected'],  // the bridge goes in H11.1
		'services/preview-target.service.ts': ['activeTarget', 'changeListeners'],
		'ui/panels/artifactForm/panel.ts': ['currentController'],
		'ui/panels/artifactPicker/preview.helpers.ts': ['UNSAFE_SNAPSHOT_KEYS'],
		'ui/panels/infoPanel/infoPanel.ts': ['current'],
		'ui/views/mainView.provider.ts': ['activeProvider'],
	},
	'pattern-doc': {
		'commands/capture/editor.capture.ts': ['EditorSelection'],
		'commands/capture/explorer.capture.ts': ['ExplorerFileInput'],
		'commands/capture/terminal.capture.ts': ['TerminalCaptureBag'],
		'commands/create-from-surface.command.ts': ['CreateSurfaceEntry'],
		'commands/variables-apply.command.ts': ['ApplyDeps'],
		'commands/variables.command.helpers.ts': ['CommandIO', 'ResolvedTarget'],
		'services/pane-width.service.ts': ['PaneMetrics', 'PaneWidthController'],
		'services/preview-mode.service.ts': ['PreviewModeController'],
		'services/preview-target.service.ts': ['VarSetRef', 'PreviewVarTarget'],
		'services/scratch-file.service.ts': ['ScratchFileArgs'],
		'services/template.service.ts': ['TemplateFileNameArgs'],
		'services/varset.service.ts': ['VarSetScanner'],
		'types/artifact-form.types.ts': ['ArtifactFormBlock', 'ArtifactFormModel', 'CaptureResult'],
		'types/artifact.types.ts': ['ArtifactTypeFormConfig', 'Artifact'],
		'types/engine.types.ts': ['VksRecord', 'EngineErrorData', 'EngineVar', 'RegionLayout', 'Layout', 'EngineBlock', 'EngineArtifact', 'TreeFile', 'SubsetRef', 'Subset', 'VarsFile', 'RenderWarning', 'Rendered', 'WriteResult', 'ModelBlock', 'EngineModel', 'Batch', 'EngineOps'],
		'types/info.types.ts': ['InfoField', 'InfoSection', 'InfoModel'],
		'types/multi-index.types.ts': ['IndexStep', 'DestCandidate', 'RunTally'],
		'types/parsed-artifact.types.ts': ['ParsedFrontmatter', 'ParsedVar', 'ParsedBlock', 'ParsedArtifactFile'],
		'types/varset.types.ts': ['VarSubSet', 'ApplyChange', 'ApplyResult', 'VarSetFormPayload', 'VarsEditPayload', 'VarsEditWirePayload'],
		'ui/panels/artifactForm/blockExpand.ts': ['FormBlockExpandCallbacks', 'FormBlockExpandController'],
		'ui/panels/artifactForm/form.html.ts': ['BuildFormHtmlArgs'],
		'ui/panels/artifactForm/panel.helpers.ts': ['SaveIO'],
		'ui/panels/artifactForm/panel.ts': ['OpenFormOpts', 'ArtifactFormController'],
		'ui/panels/artifactPicker/blockEditor.ts': ['BlockEditCallbacks', 'BlockEditController'],
		'ui/panels/artifactPicker/multiIndex.dest.ts': ['DestPickItem'],
		'ui/panels/artifactPicker/multiIndex.ts': ['MultiIndexCallbacks', 'MultiIndexRunner'],
		'ui/panels/artifactPicker/navigator.helpers.ts': ['ArtifactItem'],
		'ui/panels/artifactPicker/navigator.ts': ['ArtifactNavigator'],
		'ui/panels/artifactPicker/preview.actions.ts': ['PreviewActionsCallbacks', 'PreviewActions'],
		'ui/panels/artifactPicker/preview.batch.ts': ['BatchGate'],
		'ui/panels/artifactPicker/preview.createFile.ts': ['RunCreateFileFlowArgs', 'CreateFileIo'],
		'ui/panels/artifactPicker/preview.insert.ts': ['DeliveryIO'],
		'ui/panels/artifactPicker/preview.reread.ts': ['RereadBlock'],
		'ui/panels/artifactPicker/preview.staged.ts': ['StagedEditCallbacks', 'StagedEdit'],
		'ui/panels/artifactPicker/preview.ts': ['PreviewPanelController'],
		'ui/panels/artifactPicker/preview.types.ts': ['PreviewCallbacks'],
		'ui/panels/artifactPicker/preview.width.ts': ['PreviewWidth'],
		'ui/panels/artifactPicker/varSetController.ts': ['VarSetControllerCallbacks', 'VarSetController'],
		'ui/panels/destFolderPicker.panel.ts': ['FolderItem', 'DestFolderNavigator'],
		'ui/panels/settings.panel.ts': ['SettingsPanelLike'],
		'ui/panels/varsetForm/varsetForm.panel.ts': ['VarSetFormCallbacks', 'OpenVarSetFormOpts'],
		'ui/views/mainView.preview.ts': ['ViewTarget'],
		'ui/views/mainView.provider.ts': ['MainViewProvider'],
		'ui/views/mainView.render.ts': ['CreateItem'],
		'ui/views/variablesView.provider.ts': ['VariableNode', 'VariablesViewProvider'],
	},
};

/**
 * What still breaks a design rule. The wave that turns a file into classes takes its lines out: an
 * entry that hides nothing fails the test, so the list only shrinks.
 */
export const KNOWN_VIOLATIONS: readonly Omit<RuleViolation, 'line'>[] = Object.entries(BY_RULE).flatMap(([rule, files]) =>
	Object.entries(files).flatMap(([path, subjects]) => subjects.map(subject => ({ rule, path, subject }))));
