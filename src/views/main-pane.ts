import * as vscode from 'vscode';
import {
	MessageRouter, WebviewSurface,
	type Html, type HtmlView, type MessageHandler, type SurfaceOptions, type WebviewChannel, type WebviewMessage,
} from 'md-artifacts-client-lib-ts/vscode';
import type { ErrorReporter, LogSink } from 'md-artifacts-client-lib-ts/core';
import type { KindPresenter } from '../kinds/kind-presenter.js';
import type { CommandRunner } from '../ports/command-runner.js';
import type { PreviewPane } from '../preview/preview-pane.js';
import { WebviewAction } from '../shared/webview-action.js';
import { SETTINGS_COMMAND_ID } from '../types/constants.js';
import type { MainPaneModel } from './main-pane-view.js';

/**
 * The style sheets of each mode, in order. Every rule of `main-view.css` overrides `picker.css`
 * by source order alone, so it is last. The idle page must not load `picker.css`, whose button
 * rules would restyle its rows. Guard: `test/main-view-styles.test.ts`.
 */
export const STYLE_FILES_BY_MODE: Readonly<Record<'idle' | 'preview', readonly string[]>> = {
	idle: ['base.css', 'codicon.css', 'main-pane.css'],
	preview: ['base.css', 'picker.css', 'code-block.css', 'hljs.css', 'varset.css', 'main-view.css'],
};

/** A row click of the idle page. */
type TypeMessage = WebviewMessage & { readonly type: string };

/**
 * The main view of the activity bar: its idle page or a preview. Hiding the view disposes it but
 * not this pane, which writes the next view with what it showed last.
 *
 * Pattern: Template Method (concrete)
 *
 * @example
 * const pane = new MainPane(new WebviewChannel(new Set()), view, html, context.extensionUri, kinds, commands, errors, log);
 * vscode.window.registerWebviewViewProvider(MainPane.viewType, pane);
 */
export class MainPane extends WebviewSurface<MainPaneModel> implements PreviewPane, vscode.WebviewViewProvider {
	/** The view id of `package.json`. */
	static readonly viewType = 'md-artifacts.mainView';

	protected readonly options: SurfaceOptions;
	/** Where the messages that are not the pane's own go. Boxed: `super` needs it before `this` exists. */
	private readonly listening: { router?: Pick<MessageRouter, 'route'> | undefined };
	/** The base class keeps its channel private; `post` and `clear` need it. */
	private readonly outbox: WebviewChannel;
	/** Not named `view`: the base class has a private field of that name. */
	private webviewView: vscode.WebviewView | undefined;
	/** Settles when VS Code hands over the next view. Made anew when a view is disposed. */
	private arrival!: Promise<void>;
	private arrived!: () => void;

	/**
	 * Shows the idle page from the start.
	 *
	 * @param channel - Sends to the page.
	 * @param pages - Writes the page.
	 * @param html - Makes the nonce and the style links.
	 * @param extension - Folder of the extension; its `src/ui` holds the style sheets.
	 * @param kinds - Says which command a row of the idle page may run.
	 * @param commands - Runs it, and reveals the view.
	 * @param errors - Shows engine errors.
	 * @param log - Gets one line for each message that is dropped.
	 * @example
	 * new MainPane(channel, view, html, extensionUri, kinds, commands, errors, log);
	 */
	constructor(
		channel: WebviewChannel,
		pages: HtmlView<MainPaneModel>,
		html: Html,
		private readonly extension: vscode.Uri,
		kinds: KindPresenter,
		private readonly commands: CommandRunner,
		errors: ErrorReporter,
		log: LogSink,
	) {
		const own = MainPane.idleActions(kinds, commands);
		const router = new MessageRouter(own, errors, log);
		const names = new Set<unknown>(own.map(action => action.command));
		const listening: MainPane['listening'] = {};
		super(channel, pages, {
			// The page is untrusted: only the command name is read here, each router checks the rest.
			route: raw => names.has((raw as { command?: unknown } | null | undefined)?.command)
				? router.route(raw)
				: listening.router?.route(raw) ?? Promise.resolve(),
		}, html);
		this.listening = listening;
		this.outbox = channel;
		this.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(extension, 'src', 'ui')] };
		this.awaitView();
		this.show({ kind: 'idle' });
	}

	/**
	 * Takes the view that VS Code made, the first one or a later one.
	 *
	 * @param view - The new view.
	 * @example
	 * pane.resolveWebviewView(view);
	 */
	resolveWebviewView(view: vscode.WebviewView): void {
		this.webviewView = view;
		view.onDidDispose(() => {
			// An old view may report late, when the next one is already here.
			if (this.webviewView !== view) { return; }
			this.webviewView = undefined;
			this.awaitView();
		});
		this.attach(view);
		this.arrived();
	}

	/**
	 * Whether the view exists and is on screen.
	 *
	 * @returns `false` before the first view and while the view is hidden.
	 * @example
	 * if (pane.visible()) { return; }
	 */
	visible(): boolean { return this.webviewView?.visible === true; }

	/**
	 * Brings the view on screen, without focus when it exists. The focus command may settle before
	 * VS Code hands over the view, so this waits for the view too, with no time limit.
	 *
	 * @returns Resolves once the view can show a page.
	 * @throws When the command fails, or the view is gone again.
	 * @example
	 * await pane.reveal();
	 */
	async reveal(): Promise<void> {
		if (this.visible()) { return; }
		if (this.webviewView) {
			this.webviewView.show(true);
			return;
		}
		// Taken before the command: a view that comes and goes meanwhile must not leave this waiting.
		const arrival = this.arrival;
		await this.commands.run(`${MainPane.viewType}.focus`);
		await arrival;
		// Read through a method: the compiler would keep `webviewView` narrowed to `undefined` over the awaits.
		if (!this.current()) {
			throw new Error('main pane did not resolve after focus()');
		}
	}

	/** @inheritdoc */
	post(message: WebviewMessage): void { this.outbox.post(message); }

	/** @inheritdoc */
	clear(): void { this.outbox.clear(); }

	/** @inheritdoc */
	listen(router: Pick<MessageRouter, 'route'>): vscode.Disposable {
		this.listening.router = router;
		return new vscode.Disposable(() => {
			if (this.listening.router === router) { this.listening.router = undefined; }
		});
	}

	/** @inheritdoc */
	end(): void {
		this.listening.router = undefined;
		this.show({ kind: 'idle' });
	}

	/** @inheritdoc */
	protected styles(model: MainPaneModel): readonly vscode.Uri[] {
		const files = STYLE_FILES_BY_MODE[model.kind === 'idle' ? 'idle' : 'preview'];
		return files.map(file => vscode.Uri.joinPath(this.extension, 'src', 'ui', file));
	}

	/**
	 * @returns The view there is now.
	 * @example
	 * if (!this.current()) { return; }
	 */
	private current(): vscode.WebviewView | undefined { return this.webviewView; }

	/**
	 * Makes a new promise for the next view: a settled one would let `reveal` go on without a view.
	 *
	 * @example
	 * this.awaitView();
	 */
	private awaitView(): void {
		this.arrival = new Promise<void>(resolve => { this.arrived = resolve; });
	}

	/**
	 * The commands of the idle page. Static, because they are needed before `super`.
	 *
	 * @param kinds - Looks a type up; text of the page never becomes part of a command id.
	 * @param commands - Runs the command.
	 * @returns One action for each command of the page.
	 * @example
	 * MainPane.idleActions(kinds, commands);
	 */
	private static idleActions(kinds: KindPresenter, commands: CommandRunner): MessageHandler[] {
		const typed = (message: WebviewMessage): message is TypeMessage => typeof message['type'] === 'string';
		const run = async (id: string | undefined): Promise<void> => {
			if (id) { await commands.run(id); }
		};
		return [
			new WebviewAction<TypeMessage>('createType', message => run(kinds.createCommand(message.type)), typed),
			new WebviewAction<TypeMessage>('browseType', message => run(kinds.browseCommand(message.type)), typed),
			new WebviewAction('openSettings', () => run(SETTINGS_COMMAND_ID)),
		];
	}
}
