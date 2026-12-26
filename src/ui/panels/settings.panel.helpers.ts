import * as vscode from 'vscode';
import { MAX_VARS_HEIGHT_FRACTION, MIN_VARS_HEIGHT_FRACTION } from '../../app/bridge.services.js';
import { MAX_PANE_WIDTH_PX } from '../../types/constants.js';
import { Html } from 'md-artifacts-client-lib-ts/vscode';

const html = new Html();

/**
 * The Preview Pane section's markup.
 *
 * Kept out of `settings.panel.ts` so that file stays inside the ~400-line
 * guideline. Every visible string is resolved through `vscode.l10n.t` at
 * import time and `Html.escape`-escaped before interpolation — the fragment is
 * no longer interpolation-free, so a translated string containing `&`, `<`,
 * or a quote cannot break out of the markup around it.
 *
 * @example
 * `${MAIN_PANE_SECTION_HTML}`
 */
const previewPaneTitle = html.escape(vscode.l10n.t('Preview Pane'));
const resetTitle = html.escape(vscode.l10n.t('Restore both values to their defaults'));
const resetLabel = html.escape(vscode.l10n.t('Reset'));
const varsHeightLabel = html.escape(vscode.l10n.t('Variables height'));
const varsHeightHint = html.escape(vscode.l10n.t('Share of the pane before the list scrolls'));
const widenOnOpenLabel = html.escape(vscode.l10n.t('Widen on open'));
const widenOnOpenHint = html.escape(
    vscode.l10n.t('Fallback only — the pane measures itself and targets a third of your screen, up to {0}px', String(MAX_PANE_WIDTH_PX)),
);

export const MAIN_PANE_SECTION_HTML = /* html */`
    <div class="settings-group">
      <div class="settings-group-head">
        <p class="section-label">${previewPaneTitle}</p>
        <button id="resetMainPane" class="link-btn" title="${resetTitle}">${resetLabel}</button>
      </div>

      <div class="setting">
        <div class="setting-text">
          <label for="varsFraction">${varsHeightLabel}</label>
          <span class="setting-hint">${varsHeightHint}</span>
        </div>
        <div class="setting-control">
          <input type="range" id="varsFraction"
                 min="${MIN_VARS_HEIGHT_FRACTION}" max="${MAX_VARS_HEIGHT_FRACTION}" step="0.01">
          <output id="varsFractionOut" for="varsFraction">—</output>
        </div>
      </div>

      <div class="setting">
        <div class="setting-text">
          <label for="widthSteps">${widenOnOpenLabel}</label>
          <span class="setting-hint">${widenOnOpenHint}</span>
        </div>
        <div class="setting-control">
          <input type="range" id="widthSteps" min="0" max="20" step="1">
          <output id="widthStepsOut" for="widthSteps">—</output>
        </div>
      </div>
    </div>
`;

/**
 * Styles for the Preview Pane section.
 *
 * Every colour is a `var(--vscode-…)` token so both themes work untouched —
 * the same rule the pane's own stylesheet is guarded on.
 *
 * @example
 * `<style nonce="${nonce}">${MAIN_PANE_SECTION_CSS}</style>`
 */
export const MAIN_PANE_SECTION_CSS = /* css */`
  .settings-group {
    margin-top: 28px;
    padding-top: 16px;
    border-top: 1px solid var(--vscode-widget-border, var(--vscode-panel-border));
  }
  .settings-group-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }
  .link-btn {
    background: none;
    border: none;
    padding: 0;
    width: auto;
    color: var(--vscode-textLink-foreground);
    cursor: pointer;
    font-size: 0.85rem;
  }
  .link-btn:hover { color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
  .setting {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
    padding: 12px 0;
  }
  .setting + .setting { border-top: 1px solid var(--vscode-widget-border, transparent); }
  .setting-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .setting-text label { font-size: 0.95rem; }
  .setting-hint {
    font-size: 0.8rem;
    color: var(--vscode-descriptionForeground);
  }
  .setting-control {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 0 0 auto;
  }
  .setting-control input[type="range"] { width: 140px; accent-color: var(--vscode-focusBorder); }
  .setting-control output {
    min-width: 3.5ch;
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--vscode-descriptionForeground);
  }
`;

/**
 * Client-side wiring for the Preview Pane section.
 *
 * Concatenated into the panel's existing `<script>` block, so it reuses that
 * script's single `acquireVsCodeApi()` handle — it must never call it again,
 * as the API may be acquired only once per webview.
 *
 * @example
 * `<script nonce="${nonce}">const vscode = acquireVsCodeApi(); ${MAIN_PANE_CLIENT_JS}</script>`
 */
const offLabelJs = html.scriptString(vscode.l10n.t('Off'));

export const MAIN_PANE_CLIENT_JS = /* js */`
    const stepsInput = document.getElementById('widthSteps');
    const varsInput  = document.getElementById('varsFraction');
    const stepsOut   = document.getElementById('widthStepsOut');
    const varsOut    = document.getElementById('varsFractionOut');
    const resetBtn   = document.getElementById('resetMainPane');

    function sendMainPane(key, raw) {
      const value = Number(raw);
      if (!Number.isFinite(value)) { return; }
      vscode.postMessage({ command: 'setMainPane', key: key, value: value });
    }

    // A fraction reads as a percentage; a step count reads as itself, with 0
    // spelled out because "0" alone looks like a missing value rather than a
    // deliberate "don't resize".
    function paintVars(v)  { if (varsOut)  { varsOut.textContent  = Math.round(Number(v) * 100) + '%'; } }
    function paintSteps(v) { if (stepsOut) { stepsOut.textContent = Number(v) === 0 ? ${offLabelJs} : String(v); } }

    function wireSlider(input, paint, key) {
      if (!input) { return; }
      // 'input' fires continuously while dragging — repaint only, so the
      // settings file is not rewritten on every pixel of travel.
      input.addEventListener('input', function () { paint(input.value); });
      input.addEventListener('change', function () { sendMainPane(key, input.value); });
    }

    wireSlider(varsInput,  paintVars,  'mainPane.variablesHeightFraction');
    wireSlider(stepsInput, paintSteps, 'mainPane.previewWidthSteps');

    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        vscode.postMessage({ command: 'resetMainPane' });
      });
    }

    function applyMainPaneConfig(msg) {
      if (stepsInput && typeof msg.widthSteps === 'number') {
        stepsInput.value = msg.widthSteps;
        paintSteps(msg.widthSteps);
      }
      if (varsInput && typeof msg.varsFraction === 'number') {
        varsInput.value = msg.varsFraction;
        paintVars(msg.varsFraction);
      }
    }
`;
