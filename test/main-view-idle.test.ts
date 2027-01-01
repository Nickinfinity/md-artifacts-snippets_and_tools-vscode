import * as assert from 'node:assert';
import { Html } from 'md-artifacts-client-lib-ts/vscode';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import { ARTIFACTS } from '../src/types/constants.js';
import { IdleView, IDLE_CLIENT_JS } from '../src/views/idle-view.js';

/**
 * Unit tests for the idle page of the main pane (T4, VSX-206).
 *
 * The rows must be *derived* from the type table, never a hand-copied literal
 * list, and every interpolated value must be escaped. Which command a row may
 * run is `KindPresenter.createCommand`'s answer: a page message is untrusted.
 */

const html = new Html();
const kinds = new KindPresenter(ARTIFACTS);
const PAGE = { nonce: 'test-nonce', cspSource: "'self'", styles: html.styleLinks(['base.css']) };
const IDLE = new IdleView(html, kinds).render(undefined, PAGE);

/** The labels of the rows that post `action`, in page order. */
const labels = (action: string): string[] =>
    [...IDLE.matchAll(new RegExp(`data-action="${action}"[^>]*>\\s*<span[^>]*></span>\\s*<span class="create-row-label">([^<]*)</span>`, 'g'))]
        .map(m => m[1]);

/** The types of the rows that post `action`, in page order. */
const types = (action: string): string[] =>
    [...IDLE.matchAll(new RegExp(`data-type="(\\w+)" data-action="${action}"`, 'g'))].map(m => m[1]);

suite('mainView — idle mode', () => {

    // D-9: bare labels, no `Create ` prefix — the New/Open toggle carries the verb.
    test('buildCreateItems() labels match the live registry, in order', () => {
        assert.deepStrictEqual(labels('createType'), ['Snippets', 'AI Agents Config', 'Commands', 'Templates', 'AI Prompts']);
    });

    test('buildCreateItems() types are derived from getCreateFormTypes(), not hand-copied', () => {
        assert.deepStrictEqual(types('createType'), kinds.getCreateFormTypes());
    });

    test('renderIdleHtml escapes a "<" in a label — no raw tag reaches the document', () => {
        const hostile = new KindPresenter(ARTIFACTS.map(a => ({ ...a, name: 'Create <script>Snippets' })));
        const page = new IdleView(html, hostile).render(undefined, PAGE);
        assert.ok(page.includes('&lt;script&gt;'));
        assert.ok(!page.includes('<script>Snippets'));
    });

    test('resolveCreateCommandId resolves a create-form type to its base create id', () => {
        assert.strictEqual(kinds.createCommand('Snippet'), 'md-artifacts.create.snippets');
    });

    test('resolveCreateCommandId rejects a non-create-form type (e.g. Variables)', () => {
        assert.strictEqual(kinds.createCommand('Variables'), undefined);
    });

    test('resolveCreateCommandId rejects an arbitrary string that is not any ArtifactType', () => {
        assert.strictEqual(kinds.createCommand('NotARealType'), undefined);
    });

    test('the New rows are derived from getCreateFormTypes() — one data-action="createType" per row', () => {
        assert.strictEqual(
            [...IDLE.matchAll(/data-action="createType"/g)].length,
            kinds.getCreateFormTypes().length,
        );
    });

    test('renders a filter input', () => {
        assert.ok(IDLE.includes('id="idleFilter"'), 'no filter input rendered');
    });

    test('renders the New/Open toggle', () => {
        assert.ok(
            IDLE.includes('data-mode="new"') && IDLE.includes('data-mode="open"'),
            'the New/Open toggle is not in the markup',
        );
    });

    // Standing prohibition: IDLE_CLIENT_JS exported but never interpolated ships a dead
    // pane behind a green suite — neither the markup nor the constant-content test would
    // catch that alone. Precedent: settings-main-pane.test.ts:53-59.
    test('renderIdleHtml actually interpolates IDLE_CLIENT_JS', () => {
        assert.ok(IDLE.includes(IDLE_CLIENT_JS), 'IDLE_CLIENT_JS is exported but never rendered into the page');
    });

    // Standing prohibition (security): restored state must never reach the DOM through
    // innerHTML, or persisted webview state becomes an injection vector into the pane.
    test('IDLE_CLIENT_JS never uses innerHTML to apply restored state', () => {
        assert.ok(!IDLE_CLIENT_JS.includes('innerHTML'));
    });
});
