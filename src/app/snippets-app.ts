import * as vscode from 'vscode';
import {
	EngineRequestError, GuardedCreate, LANGUAGE_TABLES, LanguageCatalog, MdaClientFactory, SessionVault,
	type MdaClient, type MdaClientSettings, type RequestPort,
} from 'md-artifacts-client-lib-ts/core';
import { IndexFeature } from 'md-artifacts-client-lib-ts/features/indexes';
import { RenderingFeature, type RenderGateway } from 'md-artifacts-client-lib-ts/features/rendering';
import { VariablesFeature } from 'md-artifacts-client-lib-ts/features/variables';
import {
	CLIENT_MESSAGES, ErrorPresenter, ExtensionApp, Html, MessageCatalog, ModalConflictPrompt, OutputChannelLog,
	VaultWatcher, VsConfirmPrompt, VsNotifier, WebviewChannel, type ConfirmPrompt, type Notifier, type WebviewMessage,
} from 'md-artifacts-client-lib-ts/vscode';
import { INDEXES_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/indexes';
import { RENDERING_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/rendering';
import { VARIABLES_MESSAGES } from 'md-artifacts-client-lib-ts/vscode/messages/variables';
import { registerOpenSettingsCommand } from '../commands/openSettings.command.js';
import { registerInsertCommands } from '../commands/insert.command.js';
import { registerEditArtifactCommand } from '../commands/editArtifact.command.js';
import { registerCreateSurfaceCommands } from '../commands/create-from-surface.command.js';
import { registerVariablesCommands } from '../commands/variables.command.js';
import { registerVariablesSearchCommands } from '../commands/variables-search.command.js';
import { registerAddToBlankCommand } from '../commands/variables-add-blank.command.js';
import { registerVariablesMetaCommands } from '../commands/variables-meta.command.js';
import { registerVariablesInfoCommand } from '../commands/variables-info.command.js';
import { handleApplyToPreview, handleApplyToEditor, handleSaveCurrentValues, liveApplyDeps } from '../commands/variables-apply.command.js';
import { APPLY_TO_PREVIEW_COMMAND_ID, APPLY_TO_EDITOR_COMMAND_ID, SAVE_CURRENT_VALUES_COMMAND_ID } from '../commands/variables.command.helpers.js';
import { BlockLocator } from '../delivery/block-locator.js';
import { CopyToClipboard } from '../delivery/copy-to-clipboard.js';
import { CreateFile } from '../delivery/create-file.js';
import { DeliveryFlow } from '../delivery/delivery-flow.js';
import { IndexRunFlow } from '../delivery/index-run-flow.js';
import { InsertAtCursor } from '../delivery/insert-at-cursor.js';
import { OutputFileName } from '../delivery/output-file-name.js';
import { SendToTerminal } from '../delivery/send-to-terminal.js';
import { ContextKeys } from '../kinds/context-keys.js';
import { NoteMapper } from '../notes/note-mapper.js';
import { VsClipboard } from '../ports/clipboard.js';
import { VsCollisionPrompt } from '../ports/collision-prompt.js';
import { VsCommandRunner, type CommandRunner } from '../ports/command-runner.js';
import { VsDocumentOpener } from '../ports/document-opener.js';
import { VsInputPrompt } from '../ports/input-prompt.js';
import { VsTerminals } from '../ports/terminals.js';
import { BatchGate } from '../preview/batch-gate.js';
import { BlockEditSession } from '../preview/block-edit-session.js';
import { BlockWriter } from '../preview/block-writer.js';
import { EmptyPreviewView } from '../preview/empty-preview-view.js';
import { MultiBlockPreviewView } from '../preview/multi-block-preview-view.js';
import { PreviewController, type PreviewControllerParts } from '../preview/preview-controller.js';
import { PreviewDelivery, type PreviewDeliveryParts } from '../preview/preview-delivery.js';
import type { PreviewSession } from '../preview/preview-session.js';
import { PreviewView } from '../preview/preview-view.js';
import { PreviewWidth } from '../preview/preview-width.js';
import { ShownNote } from '../preview/shown-note.js';
import { StagedEdit } from '../preview/staged-edit.js';
import { VarSetDiffView } from '../preview/var-set-diff-view.js';
import { VarSetPanel, type VarSetFormOpener, type VarSetPanelParts } from '../preview/var-set-panel.js';
import { VariableSources } from '../preview/variable-sources.js';
import { CodeHighlighter } from '../shared/code-highlighter.js';
import { PaneLayout } from '../shared/pane-layout.js';
import { PaneWidthController } from '../shared/pane-width-controller.js';
import { ScratchEditor } from '../shared/scratch-editor.js';
import { VaultPlaces } from '../shared/vault-places.js';
import { SETTINGS_COMMAND_ID } from '../types/constants.js';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import { SCRATCH_SUBDIR as FORM_BLOCK_SUBDIR } from '../ui/panels/artifactForm/blockExpand.js';
import { pickerLog } from '../ui/panels/artifactPicker/shared.js';
import { openVarSetFormPanel } from '../ui/panels/varsetForm/varsetForm.panel.js';
import { VariablesStore } from '../variables/variables-store.js';
import { VariablesTree, type VariableNode } from '../variables/variables-tree.js';
import { IdleView } from '../views/idle-view.js';
import { MainPane } from '../views/main-pane.js';
import { MainPaneView } from '../views/main-pane-view.js';
import { connectBridge } from './bridge.js';
import { codeBlockView, destinations, forms, kinds, paneFocus, previewTarget, scratchFiles, settings as settingsStore, variableMapper, varSets } from './bridge.services.js';
import { SNIPPETS_MESSAGES } from './snippets-messages.js';

/** Shown with an engine that was not found; the version is the one this extension is built against. */
const INSTALL_HINT = 'cargo install --git https://github.com/Nickinfinity/md-artifacts-cli --tag v0.14.0 mda';

/** The part of `vscode.window` that registers the views. */
type ViewHost = Pick<typeof vscode.window, 'registerWebviewViewProvider' | 'createTreeView'>;

/**
 * What `build` hands to `register` and `start`.
 *
 * Pattern: DTO
 *
 * @example
 * protected register({ contextKeys }: SnippetsParts): void { this.registerVariablesPane(contextKeys); }
 */
type SnippetsParts = {
	readonly client: MdaClient;
	readonly vault: SessionVault;
	readonly errors: ErrorPresenter;
	readonly contextKeys: ContextKeys;
	readonly variables: VariablesStore;
	readonly mainPane: MainPane;
};

/** What Insert, Copy and Create File use; one of each for all previews. */
type DeliveryParts = Pick<PreviewDeliveryParts, 'flow' | 'insert' | 'terminal' | 'copy' | 'createFile'>;

/**
 * What every preview shares.
 *
 * Pattern: DTO
 *
 * @example
 * const createPreview = (session: PreviewSession) => this.preview(shared, session);
 */
type PreviewShared = Pick<PreviewControllerParts, 'pane' | 'commands' | 'errors'> & {
	readonly delivery: DeliveryParts;
	readonly writer: BlockWriter;
	readonly confirm: ConfirmPrompt;
	readonly notifier: Notifier;
	readonly varSet: Omit<VarSetPanelParts, 'preview'>;
};

/**
 * Builds every object of the extension once: one engine client, its views and its commands.
 *
 * Pattern: Composition Root, Factory Method
 *
 * @example
 * const app = new SnippetsApp(context);
 * context.subscriptions.push(app);
 * await app.activate();
 */
export class SnippetsApp extends ExtensionApp<SnippetsParts> {
	/**
	 * Takes what VS Code gives. Builds nothing yet.
	 *
	 * @param context - The extension context.
	 * @param window - Registers the views; a test passes its own.
	 * @example
	 * new SnippetsApp(context);
	 */
	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly window: ViewHost = vscode.window,
	) {
		super();
	}

	/**
	 * Builds the factory of the engine client.
	 *
	 * @param settings - What the client is built from.
	 * @returns The factory.
	 * @example
	 * this.clientFactory(settings).create();
	 */
	protected clientFactory(settings: MdaClientSettings): Pick<MdaClientFactory, 'create'> {
		return new MdaClientFactory(settings);
	}

	/** @inheritdoc */
	protected build(): SnippetsParts {
		const log = this.own(new OutputChannelLog('MD Artifacts: Engine'));
		const notifier = new VsNotifier();
		const catalog = new MessageCatalog([CLIENT_MESSAGES, VARIABLES_MESSAGES, RENDERING_MESSAGES, INDEXES_MESSAGES, SNIPPETS_MESSAGES]);

		// ── Engine client ────────────────────────────────────────────────────────
		const settings: MdaClientSettings = {
			enginePath: settingsStore.enginePath(), searchPath: process.env['PATH'], platform: process.platform,
			debug: settingsStore.engineDebug(), requiredKinds: kinds.getAllTypes(), log,
		};
		if (settings.debug === 'trace') {
			void notifier.error(vscode.l10n.t('Engine trace output may contain secrets (file contents, variable values).'));
		}
		// The client is lazy: the first request starts the engine and surfaces a missing one.
		const client = this.own(this.clientFactory(settings).create());
		const errors = new ErrorPresenter(notifier, catalog, INSTALL_HINT, () => this.restart(client, settings));

		// ── Vault and writes ─────────────────────────────────────────────────────
		const vault = new SessionVault();
		const watcher = this.own(new VaultWatcher(vault));
		const confirm = new VsConfirmPrompt();
		const conflicts = new ModalConflictPrompt(confirm);
		const writes = new GuardedCreate(client.artifacts, conflicts, errors);

		const features = {
			variables: client.use(new VariablesFeature()),
			rendering: client.use(new RenderingFeature()),
			indexes: client.use(new IndexFeature()),
		};

		// ── Shared services ──────────────────────────────────────────────────────
		const places = new VaultPlaces(vault, log);
		const notes = new NoteMapper(places, variableMapper);
		const contextKeys = new ContextKeys(client.types, new VsCommandRunner(vscode.commands), kinds);
		// It listens to the watcher itself, before the vault is set, so the first change is not missed.
		const variables = this.own(new VariablesStore(features.variables, watcher, places, vault, varSets));

		// ── Pane, preview and index run ──────────────────────────────────────────
		const commands = new VsCommandRunner(vscode.commands);
		const mainPane = this.mainPane(commands, errors);
		const shared: PreviewShared = {
			pane: mainPane, commands, confirm, errors, notifier,
			delivery: this.delivery({ client, rendering: features.rendering, catalog, notifier, errors, confirm, writes }),
			writer: new BlockWriter(client.artifacts, new BlockLocator(client.artifacts), pickerLog, writes, notes, forms),
			varSet: {
				variables: features.variables, store: variables, writes, errors, notifier, vault,
				diff: new VarSetDiffView(new Html()), form: this.varSetForm(),
			},
		};

		// Before any view is registered: the views and commands ask the engine through the bridge.
		const port = client.use<RequestPort>({ create: raw => raw });
		this.own(connectBridge({
			port, vault, watcher, errors, confirm, writes, notes, contextKeys,
			artifacts: client.artifacts, rendering: features.rendering,
			createPreview: session => this.preview(shared, session),
			indexRuns: new IndexRunFlow(features.indexes, client.artifacts, notes, destinations, catalog, notifier, pickerLog),
		}));
		return { client, vault, errors, contextKeys, variables, mainPane };
	}

	/**
	 * Builds what Insert, Copy and Create File use.
	 *
	 * @param shared - The objects of `build` that they stand on.
	 * @returns The parts.
	 * @example
	 * this.delivery({ client, rendering, catalog, notifier, errors, confirm, writes });
	 */
	private delivery({ client, rendering, catalog, notifier, errors, confirm, writes }: {
		readonly client: MdaClient; readonly rendering: RenderGateway; readonly catalog: MessageCatalog;
		readonly notifier: Notifier; readonly errors: ErrorPresenter; readonly confirm: ConfirmPrompt; readonly writes: GuardedCreate;
	}): DeliveryParts {
		const blocks = new BlockLocator(client.artifacts);
		return {
			flow: new DeliveryFlow(rendering, blocks, catalog, notifier, errors),
			insert: new InsertAtCursor(notifier),
			terminal: new SendToTerminal(confirm, errors, kinds, new VsTerminals(vscode.window)),
			copy: new CopyToClipboard(new VsClipboard(vscode.env), notifier),
			createFile: new CreateFile({
				rendering, writes, blocks, errors, notifier, destinations,
				names: new OutputFileName(kinds, new LanguageCatalog(LANGUAGE_TABLES)),
				input: new VsInputPrompt(vscode.window),
				collisions: new VsCollisionPrompt(vscode.window),
				documents: new VsDocumentOpener(vscode.workspace, vscode.window),
			}),
		};
	}

	/**
	 * Builds the main pane, on its idle page.
	 *
	 * @param commands - Runs what a row of the idle page asks for.
	 * @param errors - Shows engine errors.
	 * @returns The pane; `registerViews` gives it to VS Code.
	 * @example
	 * const pane = this.mainPane(commands, errors);
	 */
	private mainPane(commands: CommandRunner, errors: ErrorPresenter): MainPane {
		const html = new Html();
		const highlighter = new CodeHighlighter(html);
		const pages = new MainPaneView(
			new IdleView(html, kinds),
			new PreviewView(html, kinds, highlighter, codeBlockView),
			new MultiBlockPreviewView(html, highlighter),
			new EmptyPreviewView(html),
		);
		// No message is an event here: the pane posts only states, and the last one counts.
		return new MainPane(new WebviewChannel(new Set()), pages, html, this.context.extensionUri, kinds, commands, errors, pickerLog);
	}

	/**
	 * Builds the preview of one opening of the picker. The note on screen comes first: the parts
	 * read it, and none of them knows the controller.
	 *
	 * @param shared - The objects of `build` that every preview shares.
	 * @param session - What the picker gives this one.
	 * @returns The controller.
	 * @example
	 * const createPreview = (session: PreviewSession) => this.preview(shared, session);
	 */
	private preview({ pane, commands, delivery, writer, confirm, errors, notifier, varSet }: PreviewShared, session: PreviewSession): PreviewController {
		const shown = new ShownNote();
		const sources = new VariableSources();
		const batch = new BatchGate();
		const post = (message: WebviewMessage): void => { pane.post(message); };
		const getCurrentArtifact = (): ParsedArtifactFile | undefined => shown.current?.note;
		const languages = new LanguageCatalog(LANGUAGE_TABLES);
		const layout = new PaneLayout();

		const blockEdit = new BlockEditSession(
			new ScratchEditor(scratchFiles(this.storage()), languages, vscode.window, vscode.workspace, vscode.languages),
			languages, pickerLog,
			{ getCurrentArtifact, getViewColumn: () => undefined, onCodeStaged: code => { staged.stageCode(code); } },
		);
		const staged = new StagedEdit({ shown, setCache: session.onSaved, postMessage: post }, blockEdit, writer, confirm, pickerLog);
		return new PreviewController({
			shown, sources, batch, blockEdit, staged, pane, commands, errors, session, kinds,
			log: pickerLog, targets: previewTarget, window: vscode.window,
			delivery: new PreviewDelivery({ ...delivery, shown, batch, session, kinds, notifier, log: pickerLog }),
			width: new PreviewWidth(post, settingsStore, layout, measure =>
				new PaneWidthController(commands, paneFocus, layout, settingsStore.previewWidthSteps(), measure)),
			varSet: new VarSetPanel({
				...varSet,
				preview: {
					getCurrentArtifact,
					postMessage: message => { post(message as WebviewMessage); },
					rememberAppliedSet: (name, variables) => { for (const variable of variables) { sources.set(variable, name); } },
				},
			}),
		});
	}

	/**
	 * The form that names a new variable set. Built here, because `preview/` may not import `ui/`.
	 *
	 * @returns The opener.
	 * @example
	 * const form = this.varSetForm();
	 */
	private varSetForm(): VarSetFormOpener {
		return {
			// `post` and `close` are the panel's own: it owns the webview and overrides both.
			open: (values, tags, write) => {
				openVarSetFormPanel(this.context.extensionUri, { write, post: () => undefined, close: () => undefined }, { mode: 'create', values, tags });
			},
		};
	}

	/**
	 * Where the scratch files go. The folder of the workspace does not exist with no folder open.
	 *
	 * @returns The storage folder.
	 * @example
	 * scratchFiles(this.storage());
	 */
	private storage(): vscode.Uri { return this.context.storageUri ?? this.context.globalStorageUri; }

	/** @inheritdoc */
	protected register({ contextKeys, variables: store, mainPane }: SnippetsParts): void {
		const context = this.context;
		this.registerCommands(context);
		const variables = this.registerViews(mainPane, store);
		this.registerVariablesPane(context, variables.provider, variables.view, contextKeys);

		// Scratch files orphaned by a crash or hard close; each subdir is named by its owning module.
		for (const subdir of [BlockEditSession.SCRATCH_SUBDIR, FORM_BLOCK_SUBDIR]) {
			void scratchFiles(this.storage()).sweep(subdir);
		}
	}

	/** @inheritdoc */
	protected async start({ client, vault, errors, contextKeys, variables }: SnippetsParts): Promise<void> {
		// Nothing may escape: the base class would dispose every command.
		let current: string | undefined;
		try {
			current = await client.vault.current();
		} catch (e) {
			if (e instanceof EngineRequestError) { errors.report(e); }
		}
		vault.select(current);

		// Awaited, or the first right-click may show no menu items.
		await contextKeys.refresh();

		// Auto-open Settings on first use.
		if (!vault.path) {
			void vscode.commands.executeCommand(SETTINGS_COMMAND_ID);
			return;
		}
		// Warms the listing of the Variables pane.
		void variables.files();
	}

	/**
	 * Registers the commands that need no view.
	 *
	 * @param context - The extension context.
	 * @example
	 * this.registerCommands(this.context);
	 */
	private registerCommands(context: vscode.ExtensionContext): void {
		registerOpenSettingsCommand(context);
		registerInsertCommands(context);
		registerCreateSurfaceCommands(context);
		this.own(registerEditArtifactCommand(context));
	}

	/**
	 * Registers the main pane and the Variables tree. A contributed view with no provider is a
	 * permanently empty pane that reports nothing.
	 *
	 * @param pane - The main pane.
	 * @param variables - Lists the files of the tree.
	 * @returns The tree and its provider, for the commands on them.
	 * @example
	 * const { provider, view } = this.registerViews(mainPane, variables);
	 */
	private registerViews(pane: MainPane, variables: VariablesStore): { provider: VariablesTree; view: vscode.TreeView<VariableNode> } {
		this.own(this.window.registerWebviewViewProvider(MainPane.viewType, pane, { webviewOptions: { retainContextWhenHidden: true } }));

		// The provider is owned too: it listens to the variables store.
		const provider = this.own(new VariablesTree(variables, varSets));
		// createTreeView, not registerTreeDataProvider: search writes the header description.
		const view = this.own(this.window.createTreeView(VariablesTree.viewType, { treeDataProvider: provider }));
		paneFocus.track(view, pane);
		return { provider, view };
	}

	/**
	 * Registers the commands of the Variables pane.
	 *
	 * @param context - The extension context.
	 * @param provider - The tree, registered before the commands that refresh it.
	 * @param view - Its view.
	 * @param contextKeys - Shows *Apply to preview* while a preview is open.
	 * @example
	 * this.registerVariablesPane(context, provider, view, contextKeys);
	 */
	private registerVariablesPane(context: vscode.ExtensionContext, provider: VariablesTree, view: vscode.TreeView<VariableNode>, contextKeys: ContextKeys): void {
		registerVariablesCommands(context, provider);
		registerVariablesSearchCommands(context, provider, view);
		registerAddToBlankCommand(context, provider);
		registerVariablesMetaCommands(context, provider);
		registerVariablesInfoCommand(context);

		// The two commands that act on a live preview. `liveApplyDeps()` per call, so the vault is current.
		this.own(vscode.commands.registerCommand(APPLY_TO_PREVIEW_COMMAND_ID,
			(node?: VariableNode) => handleApplyToPreview(node, liveApplyDeps())));
		this.own(vscode.commands.registerCommand(APPLY_TO_EDITOR_COMMAND_ID,
			(node?: VariableNode) => handleApplyToEditor(node, liveApplyDeps())));
		this.own(vscode.commands.registerCommand(SAVE_CURRENT_VALUES_COMMAND_ID,
			() => handleSaveCurrentValues(liveApplyDeps())));
		// The pane shows Apply-to-preview only while a preview is open.
		this.own(new vscode.Disposable(previewTarget.onChanged(active => { void contextKeys.setPreviewActive(active); })));
	}

	/**
	 * What *Restart* does. The client keeps the path and debug level it was built with, so a changed
	 * setting needs a new window.
	 *
	 * @param client - The client of this window.
	 * @param built - What it was built from.
	 * @example
	 * this.restart(client, settings);
	 */
	private restart(client: MdaClient, built: MdaClientSettings): void {
		if (settingsStore.enginePath() !== built.enginePath || settingsStore.engineDebug() !== built.debug) {
			void vscode.commands.executeCommand('workbench.action.reloadWindow');
			return;
		}
		client.restart();
	}
}
