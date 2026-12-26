import * as vscode from 'vscode';
import type * as Bridge from '../src/app/bridge.js';
import type * as Navigator from '../src/ui/panels/artifactPicker/navigator.helpers.js';
import type * as Dest from '../src/ui/panels/artifactPicker/multiIndex.dest.js';
import type * as Variables from '../src/ui/views/variablesView.provider.js';
import { LANGUAGE_TABLES, LanguageCatalog } from 'md-artifacts-client-lib-ts/core';
import type { ParsedArtifactFile, ParsedBlock, ParsedVar } from '../src/types/parsed-artifact.types.js';
import { Golden } from './golden.js';
import { SpanishTexts } from './spanish-texts.js';

const golden = new Golden('lists');

/** JSON of a list; a `Uri` is written as its `path`, so no machine detail is stored. */
function json(value: unknown): string {
    return JSON.stringify(value, function (this: Record<string, unknown>, key: string, v: unknown) {
        const raw = this[key];
        return raw instanceof vscode.Uri ? raw.path : v;
    }, 2) + '\n';
}

const vars: ParsedVar[] = [{ name: 'VK-port', defaultValue: '3000' }, { name: 'host', defaultValue: '' }];

function file(name: string, extra: Partial<ParsedArtifactFile> = {}): ParsedArtifactFile {
    return {
        filePath: `/vault/Snippets/${name}.md`, fileName: name, relativePath: `${name}.md`,
        frontmatter: { artifactType: 'Snippet' }, code: '', vars: [], blocks: [], ...extra,
    };
}

const parsed: Record<string, ParsedArtifactFile> = {
    'Snippets/full.md': file('full', {
        frontmatter: { artifactType: 'Snippet', title: 'Full <b> "title"', description: 'Parsed description', tags: ['web', 'node'] },
        vars,
    }),
    'Snippets/sub/vars.md': file('vars', { vars }),
    'Snippets/sub/tags.md': file('tags', { frontmatter: { artifactType: 'Snippet', tags: ['only'] } }),
};

/** Picker rows: the direct builder cases, then one whole tree level with and without the back row. */
function pickerItems(navigator: typeof Navigator): unknown {
    const root = '/vault/Snippets';
    const build = (rel: string, isDir: boolean, fallback: string): unknown =>
        navigator.buildItem(vscode.Uri.file(`/vault/${rel}`), isDir, fallback, parsed[rel], root, rel);
    const tree = {
        dirs: ['sub'],
        files: [
            { path: 'Snippets/full.md', name: 'full' },
            { path: 'Snippets/sub/vars.md', name: 'vars', title: 'Listed title', description: 'Listed description' },
            { path: 'Snippets/sub/tags.md', name: 'tags' },
            { path: 'Snippets/plain.md', name: 'plain' },
            { path: 'Snippets/bad.md', name: 'bad', error: { code: 'file.invalid' } },
        ],
    };
    const cached = (rel: string): ParsedArtifactFile | undefined => parsed[rel];
    return {
        built: [
            build('Snippets/sub', true, 'sub'),
            build('Snippets/full.md', false, 'full'),
            build('Snippets/sub/vars.md', false, 'vars'),
            build('Snippets/sub/tags.md', false, 'tags'),
            build('Snippets/plain.md', false, 'plain'),
        ],
        topLevel: navigator.treeToItems(tree, 'Snippets', false, '/vault', cached),
        withBack: navigator.treeToItems(tree, 'Snippets', true, '/vault', cached),
        emptyDirRel: navigator.treeToItems({ dirs: ['Snippets'], files: [] }, '', false, '/vault'),
    };
}

/**
 * Runs the chooser with a recording `showQuickPick`. The rows and title are read before the
 * first await, so calling this inside `SpanishTexts.during` gets the Spanish texts.
 */
function destinationItems(dest: typeof Dest): Promise<unknown> {
    const win = vscode.window as { showQuickPick: unknown };
    const original = win.showQuickPick;
    const seen: unknown[] = [];
    win.showQuickPick = (items: unknown, options: unknown): Promise<undefined> => {
        seen.push({ items, options });
        return Promise.resolve(undefined);
    };
    try {
        return dest.chooseStepDestination({
            workspaceRoot: vscode.Uri.file('/vault/project'),
            candidates: [
                { relPath: 'src/app', label: 'src/app', detail: 'Suggested — mirrors the index' },
                { relPath: '', label: '/', detail: 'From the index' },
            ],
            targetName: 'Button.tsx',
        }).then(() => seen);
    } finally {
        win.showQuickPick = original;
    }
}

function block(heading: string, description: string, blockVars: ParsedVar[]): ParsedBlock {
    return { heading, description, code: '', vars: blockVars };
}

/** The three file shapes, plus an empty and an unnamed sub-set, a long value and control characters. */
const variableFiles: ParsedArtifactFile[] = [
    file('sets', {
        frontmatter: { artifactType: 'Variables', title: 'Sets\nfile', description: 'All sets', tags: ['dev', 'api'] },
        blocks: [
            block('Local', 'A description that is longer than the forty character limit', vars),
            block('Empty', '', []),
            block('', '', [{ name: 'VK-long', defaultValue: 'x'.repeat(41) }, { name: 'VK-tab', defaultValue: 'a\tb' }]),
        ],
    }),
    file('flat', { frontmatter: { artifactType: 'Variables' }, vars }),
    file('blank', { frontmatter: { artifactType: 'Variables' } }),
];

/** Flat node list, then what the provider renders for each node. */
function variableRows(view: typeof Variables): unknown {
    const nodes = view.buildVariableNodes(variableFiles);
    // Loaded here: `SpanishTexts` gives the provider a bridge of its own. The provider only listens to the store.
    const { connectBridge } = require('../src/app/bridge.js') as typeof Bridge;
    const handle = connectBridge({ store: { onChange: () => new vscode.Disposable(() => undefined) } } as unknown as Bridge.BridgeParts);
    const provider = new view.VariablesViewProvider();
    try {
        return { nodes, treeItems: nodes.map(n => provider.getTreeItem(n)) };
    } finally {
        provider.dispose();
        handle.dispose();
    }
}

suite('golden: lists and language lookups', () => {
    const load = {
        navigator: (): typeof Navigator => require('../src/ui/panels/artifactPicker/navigator.helpers.js'),
        dest: (): typeof Dest => require('../src/ui/panels/artifactPicker/multiIndex.dest.js'),
        variables: (): typeof Variables => require('../src/ui/views/variablesView.provider.js'),
    };

    test('picker items', () => {
        golden.assert('picker-items.json', json(pickerItems(load.navigator())));
        golden.assert('picker-items.es.json', json(new SpanishTexts().during(() => pickerItems(load.navigator()))));
    });

    test('destination items', async () => {
        golden.assert('destination-items.json', json(await destinationItems(load.dest())));
        const spanish = new SpanishTexts().during(() => destinationItems(load.dest()));
        golden.assert('destination-items.es.json', json(await spanish));
    });

    test('variable tree rows', () => {
        golden.assert('variable-rows.json', json(variableRows(load.variables())));
        golden.assert('variable-rows.es.json', json(new SpanishTexts().during(() => variableRows(load.variables()))));
    });

    test('language lookups', () => {
        const languages = new LanguageCatalog(LANGUAGE_TABLES);
        const pairs = (table: Readonly<Record<string, string>>, look: (id: string) => string): [string, string][] =>
            [...Object.keys(table), 'constructor', 'unknown-id!'].map(id => [id, look(id)]);
        golden.assert('language-lookups.json', json({
            LANG_ALIAS: pairs(LANGUAGE_TABLES.alias, id => languages.normalize(id)),
            LANG_FENCE: pairs(LANGUAGE_TABLES.fence, id => languages.toFence(id)),
            LANG_EXT: pairs(LANGUAGE_TABLES.extension, id => languages.extension(id)),
        }));
    });
});
