import * as assert from 'node:assert';
import type { ArtifactFormModel } from '../src/types/artifact-form.types.js';
import type { ArtifactType } from '../src/types/parsed-artifact.types.js';
import type { VarSetFormPayload, VarsEditPayload } from '../src/types/varset.types.js';
import { Golden } from './golden.js';
import { SpanishTexts } from './spanish-texts.js';

const MODES = ['create', 'edit'] as const;
type Mode = typeof MODES[number];

/** A page and the client script it must carry; the script is stored once, not in every page. */
interface Screen {
    readonly page: string;
    readonly html: string;
    readonly scriptName: string;
    readonly script: string;
}

const CSP = 'CSP-SOURCE';
const NONCE = 'NONCE';
const sheets = (...names: string[]): string[] => names.map(n => `WEBVIEW-ROOT/src/ui/${n}`);
const TAGS = ['api', '"quoted" & <tag>'];

/** What an edit opens with: every field of the type filled, with characters that need escaping. */
function editModel(base: ArtifactFormModel, multi: boolean): ArtifactFormModel {
    const block = {
        ...base.blocks[0],
        code: 'echo "<VK-host>" && echo \'a & b\'\necho done',
        vars: [{ name: 'VK-host', defaultValue: 'local "host" <1>' }],
    };
    return {
        ...base,
        title: 'A "title" & <more>',
        description: 'First line\n</textarea> & second',
        tags: TAGS,
        extension: '.tsx',
        target: 'CLAUDE.md',
        provider: 'Claude',
        model: 'Opus',
        version: '4.8',
        blocks: multi
            ? [
                { ...block, heading: 'Development "one"', description: 'Local <server>.' },
                { ...block, heading: 'Production', description: '', code: 'echo two', vars: [] },
            ]
            : [block],
    };
}

/** The artifact form of every create-form type, built as `artifactForm/panel.ts` builds it. */
function artifactScreens(suffix: string): Screen[] {
    const config = require('../src/services/artifact-type-config.service.js') as typeof import('../src/services/artifact-type-config.service.js');
    const { buildFormHtml } = require('../src/ui/panels/artifactForm/form.html.js') as typeof import('../src/ui/panels/artifactForm/form.html.js');
    const { formCodeBlockHtml } = require('../src/ui/panels/artifactForm/form.blocks.js') as typeof import('../src/ui/panels/artifactForm/form.blocks.js');
    const { defaultModel } = require('../src/ui/panels/artifactForm/form.helpers.js') as typeof import('../src/ui/panels/artifactForm/form.helpers.js');
    const { FORM_CLIENT_JS } = require('../src/ui/panels/artifactForm/form.clientJs.js') as typeof import('../src/ui/panels/artifactForm/form.clientJs.js');

    return config.getCreateFormTypes().flatMap((type: ArtifactType) => MODES.map((mode: Mode): Screen => ({
        page: `${type}-${mode}${suffix}.html`,
        html: buildFormHtml({
            model: mode === 'create' ? defaultModel(type) : editModel(defaultModel(type), config.canMultiBlock(type)),
            cspSource: CSP,
            cssUri: sheets('base.css', 'form.css', 'code-block.css'),
            nonce: NONCE,
            codeBlockHtml: formCodeBlockHtml,
            clientJs: FORM_CLIENT_JS,
        }),
        scriptName: `artifact-client${suffix}.js`,
        script: FORM_CLIENT_JS,
    })));
}

/** The variable-set form in both modes, built as `varsetForm.panel.ts` builds it. */
function varSetScreens(suffix: string): Screen[] {
    const { renderVarSetFormHtml, buildVarSetFormClientJs } = require('../src/ui/panels/varsetForm/varsetForm.render.js') as typeof import('../src/ui/panels/varsetForm/varsetForm.render.js');
    const payloads: Record<Mode, VarSetFormPayload | VarsEditPayload> = {
        create: { title: '', description: '', tags: TAGS, pairs: [['VK-host', 'local "host" <1>'], ['VK-port', '']] },
        edit: {
            title: 'A "title" & <more>',
            description: '</textarea> & more',
            tags: TAGS,
            env: 'production',
            subSets: [
                { heading: 'Dev "one"', description: 'Local <server>.', pairs: [['VK-host', 'localhost'], ['legacy', '&']] },
                { heading: 'Prod', pairs: [['VK-host', 'prod.example']] },
            ],
        },
    };
    const tagsJs = JSON.stringify(TAGS).replaceAll('<', String.raw`\u003c`);

    return MODES.map((mode: Mode): Screen => ({
        page: `varset-${mode}${suffix}.html`,
        html: renderVarSetFormHtml(
            payloads[mode],
            mode === 'edit' ? sheets('base.css', 'codicon.css', 'form.css') : sheets('base.css', 'form.css'),
            CSP,
            NONCE,
            mode,
        ),
        scriptName: `varset-client-${mode}${suffix}.js`,
        script: buildVarSetFormClientJs(mode, tagsJs),
    }));
}

/** Compares each page, with its script cut out, and each script against the stored files. */
function assertScreens(screens: readonly Screen[]): void {
    const golden = new Golden('forms');
    assert.ok(screens.length > 0);
    for (const { page, html, scriptName, script } of screens) {
        assert.ok(script.length > 0 && html.includes(script), `${page} does not carry ${scriptName}`);
        golden.assert(scriptName, script);
        golden.assert(page, html.replace(script, () => 'CLIENT-SCRIPT'));
    }
}

suite('golden — forms', () => {
    const builders = [['artifact form', artifactScreens], ['variable-set form', varSetScreens]] as const;

    for (const [label, build] of builders) {
        test(`${label}: create and edit`, () => {
            assertScreens(build(''));
        });

        test(`${label}: create and edit, in Spanish`, () => {
            const screens = new SpanishTexts().during(() => build('.es'));
            assert.notStrictEqual(screens[0].html, build('')[0].html, 'the Spanish texts were not loaded');
            assertScreens(screens);
        });
    }
});
