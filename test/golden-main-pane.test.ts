import type { MainViewPreviewState } from '../src/ui/views/mainView.preview.js';
import type { ParsedArtifactFile } from '../src/types/parsed-artifact.types.js';
import { Golden } from './golden.js';
import { SpanishTexts } from './spanish-texts.js';

/**
 * Goldens of every screen the main pane shows, in English and Spanish, each page with its
 * client script. A refactor must not change one byte of them.
 */

const CSS = ['base.css', 'codicon.css'];
const CSP = 'CSP-SOURCE';
const NONCE = 'NONCE';

/** One artifact with every optional header field, so its markup is in the golden. */
const SNIPPET: ParsedArtifactFile = {
    filePath:     '/vault/Snippets/demo.md',
    fileName:     'demo',
    relativePath: 'Snippets/demo.md',
    frontmatter:  {
        artifactType: 'Snippet', title: 'Demo <snippet>', language: 'javascript',
        description: 'Logs a "greeting" & more', env: 'dev', target: 'node', tags: ['log', 'demo'],
    },
    code:         "const msg = '<VK-msg>';\nconsole.log(msg, '<VK-host>');",
    vars:         [{ name: 'VK-msg', defaultValue: 'hi' }, { name: 'VK-host', defaultValue: '' }],
    blocks:       [],
};

const STATES: Readonly<Record<string, MainViewPreviewState>> = {
    'preview-empty':              { kind: 'empty' },
    'preview-variables':          { kind: 'single', artifact: SNIPPET, varSources: { 'VK-host': 'Servers' } },
    'preview-no-variables':       { kind: 'single', artifact: { ...SNIPPET, code: 'console.log(1);', vars: [] } },
    'preview-insert-unavailable': { kind: 'single', artifact: SNIPPET, insertAvailable: false },
    'preview-whole-file':         {
        kind: 'single',
        artifact: { ...SNIPPET, frontmatter: { ...SNIPPET.frontmatter, artifactType: 'Template' } },
        insertAvailable: false,
    },
    'preview-blocks':             {
        kind: 'multi',
        artifact: {
            ...SNIPPET,
            blocks: [
                { heading: 'First', code: 'echo <VK-msg>', fenceLang: 'bash', description: 'Says <it>', vars: [SNIPPET.vars[0]!] },
                { heading: 'Second', code: 'let a = 1;', description: '', vars: [] },
            ],
        },
    },
};

/** Renders every screen with modules loaded now, so that Spanish texts reach them. */
function renderPages(): Record<string, string> {
    const idle = require('../src/ui/views/mainView.render.js') as typeof import('../src/ui/views/mainView.render.js');
    const preview = require('../src/ui/views/mainView.preview.js') as typeof import('../src/ui/views/mainView.preview.js');
    const pages: Record<string, string> = {
        idle: idle.renderIdleHtml(idle.buildCreateItems(), CSS, CSP, NONCE, idle.buildBrowseItems()),
    };
    for (const [name, state] of Object.entries(STATES)) {
        pages[name] = preview.renderMainViewPreviewHtml(state, CSS, CSP, NONCE);
    }
    return pages;
}

suite('golden — main pane', () => {
    const golden = new Golden('main-pane');

    for (const [name, html] of Object.entries(renderPages())) {
        test(`${name}`, () => golden.assert(`${name}.html`, html));
    }
    for (const [name, html] of Object.entries(new SpanishTexts().during(renderPages))) {
        test(`${name} in Spanish`, () => golden.assert(`${name}.es.html`, html));
    }
});
