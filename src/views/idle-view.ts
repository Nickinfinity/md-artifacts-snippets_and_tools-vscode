import * as vscode from 'vscode';
import type { Html, HtmlView, PageParts } from 'md-artifacts-client-lib-ts/vscode';
import type { KindPresenter } from '../kinds/kind-presenter.js';
import type { ArtifactType } from '../types/parsed-artifact.types.js';

/**
 * The idle page of the main pane: a filter, the New/Open toggle, one list of rows for each and a
 * Settings row. The rows come from the type table, so a new type needs no change here.
 *
 * Pattern: Composite
 *
 * @example
 * const view = new IdleView(html, kinds);
 */
export class IdleView implements HtmlView<undefined> {
	/**
	 * @param html - Escapes every value of the page.
	 * @param kinds - Names the types of both lists.
	 * @example
	 * new IdleView(new Html(), new KindPresenter(ARTIFACTS));
	 */
	constructor(private readonly html: Html, private readonly kinds: KindPresenter) {}

	/**
	 * Writes the whole page. The Open rows ship `hidden`, so they never flash before the script runs.
	 *
	 * @param _model - The page shows nothing of a model.
	 * @param page - Nonce, CSP source and style links of this render.
	 * @returns The document.
	 * @example
	 * view.render(undefined, page);
	 */
	render(_model: undefined, page: PageParts): string {
		const rows = this.rows(this.kinds.getCreateFormTypes(), 'createType', 'add', false);
		const browseRows = this.rows(this.kinds.getBrowseTypes(), 'browseType', 'search', true);

    return /* html */`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src ${page.cspSource} 'nonce-${page.nonce}'; script-src 'nonce-${page.nonce}'; font-src ${page.cspSource};">
${page.styles}
<style nonce="${page.nonce}">
  .create-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    margin-bottom: 4px;
    text-align: left;
  }
  .create-row-label { flex: 1; }
  /* Pins Settings to the bottom without a fixed height: the body is the flex
     column and the spacer takes whatever is left over. */
  body.popup-body { display: flex; flex-direction: column; min-height: 100vh; }
  .pane-spacer { flex: 1 1 auto; }
  .pane-section-label {
    margin: 14px 0 6px;
    font-size: 0.85rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--vscode-descriptionForeground);
  }
  .pane-footer {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--vscode-widget-border, transparent);
  }
</style>
</head>
<body class="popup-body">
  <div class="idle-filter-wrap">
    <input type="text" id="idleFilter" aria-label="${this.html.escape(vscode.l10n.t('Filter artifact types'))}" placeholder="${this.html.escape(vscode.l10n.t('Filter…'))}">
    <button type="button" id="idleFilterClear" aria-label="${this.html.escape(vscode.l10n.t('Clear filter'))}" title="${this.html.escape(vscode.l10n.t('Clear filter'))}" hidden>
      <span class="codicon codicon-close" aria-hidden="true"></span>
    </button>
  </div>
  <div class="idle-toggle" role="group">
    <button type="button" class="idle-toggle-btn is-active" data-mode="new" aria-pressed="true">${this.html.escape(vscode.l10n.t('New'))}</button>
    <button type="button" class="idle-toggle-btn" data-mode="open" aria-pressed="false">${this.html.escape(vscode.l10n.t('Open'))}</button>
  </div>
  <div class="create-list">${rows}${browseRows}</div>
  <div class="pane-spacer"></div>
  <div class="pane-footer">
    <button class="create-row" id="paneSettingsBtn">
      <span class="codicon codicon-gear" aria-hidden="true"></span>
      <span class="create-row-label">${this.html.escape(vscode.l10n.t('Settings'))}</span>
    </button>
  </div>
<script nonce="${page.nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  ${IDLE_CLIENT_JS}
})();
</script>
</body>
</html>`;
	}

	/**
	 * One list of rows. A row carries its own `data-action`, which is the command a click posts.
	 *
	 * @param types - The types, one row each.
	 * @param action - `createType` or `browseType`.
	 * @param icon - Codicon name, without the `codicon-` prefix.
	 * @param startHidden - Whether the rows ship `hidden`.
	 * @returns The HTML.
	 * @example
	 * this.rows(['Snippet'], 'createType', 'add', false);
	 */
	private rows(types: readonly ArtifactType[], action: string, icon: string, startHidden: boolean): string {
		const hiddenAttr = startHidden ? ' hidden' : '';
		return types.map(type => `
      <button class="create-row" data-type="${this.html.escape(type)}" data-action="${this.html.escape(action)}"${hiddenAttr}>
        <span class="codicon codicon-${this.html.escape(icon)}" aria-hidden="true"></span>
        <span class="create-row-label">${this.html.escape(this.kinds.getEntry(type).name)}</span>
      </button>`).join('');
	}
}

/**
 * Idle-pane client script — filter input, New/Open toggle, and the delegated
 * row-click handler, concatenated inside the wrapper's own IIFE.
 *
 * Does **not** call `acquireVsCodeApi()` itself (only once per webview is
 * legal): the wrapper declares `const vscode = acquireVsCodeApi();` before
 * concatenating this constant, the same pattern `settings.panel.ts` uses
 * for `MAIN_PANE_CLIENT_JS`.
 *
 * One predicate (`applyFilter`) recomputes every row's `hidden` on both a
 * filter keystroke and a toggle click, so the two writers can never disagree
 * about a row mid-session. `mode` and the filter query persist via
 * `vscode.setState`/`getState` — `mode` is narrowed to the two known literals
 * on read-back so a corrupted or hostile persisted value can never reach
 * `dataset`/`classList`/`aria-pressed` un-validated, and the restored query
 * is assigned only to `#idleFilter.value`, never through `innerHTML`.
 *
 * @example
 * `<script nonce="${nonce}">const vscode = acquireVsCodeApi(); ${IDLE_CLIENT_JS}</script>`
 */
export const IDLE_CLIENT_JS = /* js */`
  var toggleBtns = document.querySelectorAll('.idle-toggle-btn');
  var filterInput = document.getElementById('idleFilter');
  var clearBtn = document.getElementById('idleFilterClear');
  var mode = 'new';

  function applyFilter() {
    var query = (filterInput.value || '').toLowerCase();
    var wantAction = mode === 'open' ? 'browseType' : 'createType';
    document.querySelectorAll('.create-row[data-type]').forEach(function (row) {
      var label = (row.textContent || '').toLowerCase();
      row.hidden = !(row.dataset.action === wantAction && label.indexOf(query) !== -1);
    });
    // The clear affordance only exists while there is something to clear, so an
    // empty filter shows no dead button. Driven from applyFilter rather than the
    // input listener alone so every path that changes the query - typing, the
    // toggle, and the getState() restore - agrees about the button's visibility.
    if (clearBtn) { clearBtn.hidden = filterInput.value === ''; }
  }

  function setMode(next) {
    mode = next === 'open' ? 'open' : 'new';
    toggleBtns.forEach(function (btn) {
      var active = btn.dataset.mode === mode;
      if (active) { btn.classList.add('is-active'); } else { btn.classList.remove('is-active'); }
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    applyFilter();
    vscode.setState({ mode: mode, query: filterInput.value });
  }

  toggleBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      setMode(btn.dataset.mode);
    });
  });

  filterInput.addEventListener('input', function () {
    applyFilter();
    vscode.setState({ mode: mode, query: filterInput.value });
  });

  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      filterInput.value = '';
      applyFilter();
      // Persist the emptied query, or a pane hide/reveal restores the filter the
      // user just cleared - a WebviewView hide disposes the view, so getState()
      // is the only thing that survives it.
      vscode.setState({ mode: mode, query: '' });
      filterInput.focus();
    });
  }

  document.querySelectorAll('.create-row[data-type]').forEach(function (el) {
    el.addEventListener('click', function () {
      vscode.postMessage({ command: el.dataset.action, type: el.dataset.type });
    });
  });
  var settingsBtn = document.getElementById('paneSettingsBtn');
  if (settingsBtn) {
    settingsBtn.addEventListener('click', function () {
      vscode.postMessage({ command: 'openSettings' });
    });
  }

  var restored = vscode.getState();
  if (restored) {
    filterInput.value = typeof restored.query === 'string' ? restored.query : '';
    setMode(restored.mode);
  }
`;
