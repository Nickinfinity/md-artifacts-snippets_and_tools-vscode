import type { HtmlView, PageParts } from 'md-artifacts-client-lib-ts/vscode';
import { Html } from 'md-artifacts-client-lib-ts/vscode';
import type { PreviewView } from '../src/preview/preview-view.js';
import type { MainPaneModel } from '../src/views/main-pane-view.js';

/**
 * The pages of the main pane, built as `SnippetsApp` builds them. The modules are loaded when it
 * is made, so that Spanish texts reach them.
 *
 * Pattern: Test Fixture
 *
 * @example
 * const html = new MainPanePages().all.render({ kind: 'idle' }, MainPanePages.page());
 */
export class MainPanePages {
    /** Picks the page for what the pane shows. */
    readonly all: HtmlView<MainPaneModel>;
    /** The preview of one block. */
    readonly single: PreviewView;

    constructor() {
        const { KindPresenter } = require('../src/kinds/kind-presenter.js') as typeof import('../src/kinds/kind-presenter.js');
        const { ARTIFACTS } = require('../src/types/constants.js') as typeof import('../src/types/constants.js');
        const { CodeHighlighter } = require('../src/shared/code-highlighter.js') as typeof import('../src/shared/code-highlighter.js');
        const { CodeBlockView } = require('../src/preview/code-block-view.js') as typeof import('../src/preview/code-block-view.js');
        const { PreviewView: Single } = require('../src/preview/preview-view.js') as typeof import('../src/preview/preview-view.js');
        const { MultiBlockPreviewView } = require('../src/preview/multi-block-preview-view.js') as typeof import('../src/preview/multi-block-preview-view.js');
        const { EmptyPreviewView } = require('../src/preview/empty-preview-view.js') as typeof import('../src/preview/empty-preview-view.js');
        const { IdleView } = require('../src/views/idle-view.js') as typeof import('../src/views/idle-view.js');
        const { MainPaneView } = require('../src/views/main-pane-view.js') as typeof import('../src/views/main-pane-view.js');
        const html = new Html();
        const kinds = new KindPresenter(ARTIFACTS);
        const highlighter = new CodeHighlighter(html);
        this.single = new Single(html, kinds, highlighter, new CodeBlockView(html, highlighter));
        this.all = new MainPaneView(new IdleView(html, kinds), this.single, new MultiBlockPreviewView(html, highlighter), new EmptyPreviewView(html));
    }

    /** What the pane hands a page. @example MainPanePages.page('NONCE', 'csp', ['base.css']); */
    static page(nonce = 'n', cspSource = 'csp', css: readonly string[] = []): PageParts {
        return { nonce, cspSource, styles: new Html().styleLinks(css) };
    }
}
