import * as vscode from 'vscode';
import { Html } from 'md-artifacts-client-lib-ts/vscode';

const html = new Html();

/**
 * THE client-side tag behaviour — `renderTags()` / `wireTagInput()` over a
 * module-scoped `tags` array the host script must declare.
 *
 * Contract for the consuming script, all three required:
 *  - declare `let tags = [...]` before interpolating this;
 *  - provide `esc()` (from `WEBVIEW_ESC_LBL_JS`) for attribute escaping;
 *  - provide `markDirty()` — a no-op is fine for forms with no dirty tracking.
 *
 * Calling `renderTags()` once on load both paints the chips and wires the input.
 *
 * @example
 * `let tags = ${tagsJs}; function markDirty(){} ${TAGS_FIELD_CLIENT_JS} renderTags();`
 */
export const TAGS_FIELD_CLIENT_JS = `
  function renderTags() {
    const row = document.getElementById('tags-row');
    if (!row) { return; }
    const input = document.getElementById('tag-input');
    const chips = tags.map(function(t) {
      const safeTag = esc(t); // untrusted tag text — escape before it hits an attribute
      return '<span class="tag-chip">' + safeTag +
        '<button class="tag-remove" data-tag="' + safeTag + '" aria-label="' + ${html.scriptString(html.escape(vscode.l10n.t('Remove {0}', '{0}')))}.replace('{0}', safeTag) + '">\\xd7</button>' +
        '</span>';
    }).join('');
    row.innerHTML = chips + (input ? input.outerHTML : '<input type="text" id="tag-input" class="tag-input" placeholder="' + ${html.scriptString(html.escape(vscode.l10n.t('Add tag…')))} + '">');
    wireTagInput();
  }

  function wireTagInput() {
    const input = document.getElementById('tag-input');
    if (!input) { return; }
    input.addEventListener('keydown', function(ev) {
      if (ev.key === ',' || ev.key === ']' || ev.key === 'Enter') {
        ev.preventDefault();
        const val = input.value.trim();
        if (val && !tags.includes(val)) { tags.push(val); markDirty(); renderTags(); }
        else { input.value = ''; }
      }
    });
    document.querySelectorAll('.tag-remove').forEach(function(btn) {
      btn.addEventListener('click', function() {
        const tag = btn.dataset.tag;
        tags = tags.filter(function(t) { return t !== tag; });
        markDirty();
        renderTags();
      });
    });
  }
`;
