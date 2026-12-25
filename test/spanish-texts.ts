import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

const BUNDLE = path.resolve(__dirname, '../../l10n/bundle.l10n.es.json');
/** Compiled sources: the modules that read `vscode.l10n.t`, some of them at import. */
const COMPILED_SRC = path.resolve(__dirname, '../src') + path.sep;

/**
 * Loads modules as they would load in a Spanish VS Code: stands in for `vscode.l10n.t`, because
 * the test host runs in English and the client scripts read their texts at import.
 *
 * Pattern: Proxy (test double)
 *
 * @example
 * const html = new SpanishTexts().during(() => require('../src/ui/x.js').render());
 */
export class SpanishTexts {
    private readonly bundle = JSON.parse(fs.readFileSync(BUNDLE, 'utf8')) as Record<string, string>;

    /**
     * Runs `load` with the Spanish texts and freshly loaded modules, then restores both, also
     * when `load` throws. `load` must `require` what it renders with, and must be synchronous.
     *
     * @param load - Loads the modules and gives the text.
     * @returns What `load` gives.
     *
     * @example
     * new SpanishTexts().during(() => require('../src/ui/panels/artifactForm/form.clientJs.js').FORM_CLIENT_JS);
     */
    during<T>(load: () => T): T {
        const l10n = vscode.l10n as { t: unknown };
        const english = l10n.t;
        const modules = this.takeModules();
        l10n.t = (message: string, ...args: unknown[]): string => this.translate(message, args);
        try {
            return load();
        } finally {
            l10n.t = english;
            this.takeModules();
            Object.assign(require.cache, modules);
        }
    }

    /** Takes the compiled sources out of the require cache and gives them back to the caller. */
    private takeModules(): NodeJS.Dict<NodeJS.Module> {
        const taken: NodeJS.Dict<NodeJS.Module> = {};
        for (const id of Object.keys(require.cache).filter(k => k.startsWith(COMPILED_SRC))) {
            taken[id] = require.cache[id];
            delete require.cache[id];
        }
        return taken;
    }

    /** The Spanish text with `{0}` or `{name}` filled in; an unknown text stays English, as in VS Code. */
    private translate(message: string, args: readonly unknown[]): string {
        const [first] = args;
        const values = (typeof first === 'object' && first !== null ? first : args) as Record<string, unknown>;
        return (this.bundle[message] ?? message).replace(/\{([^{}]+)\}/g, (hole, key: string) => (key in values ? String(values[key]) : hole));
    }
}
