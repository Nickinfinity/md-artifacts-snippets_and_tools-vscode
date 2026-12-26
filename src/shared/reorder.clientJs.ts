import { Html } from 'md-artifacts-client-lib-ts/vscode';
import { ReorderButtonsView } from './reorder-buttons-view.js';

const html = new Html();

// Placeholders the client swaps for an item class and attributes — so markup a
// script builds at runtime comes from the same template as the server's.
const ITEM_SLOT  = '__REORDER_ITEM__';
const ATTRS_SLOT = '__REORDER_ATTRS__';

/**
 * Client half of the reorder control. Defines, inside the host IIFE:
 *
 * - `reorderButtonsHtml(item, attrs)` — the {@link ReorderButtonsView} markup,
 *   for rows/cards a script creates (call `reorderRefreshAll` after inserting);
 * - `reorderRefreshAll(root)` — re-applies first/last disabling for every list
 *   under `root` (each list is an item's same-class siblings);
 * - `reorderWire(container, onMoved)` — one delegated click listener moving the
 *   clicked button's item; `onMoved(item)` runs after a move (dirty state,
 *   re-indexing).
 *
 * @example
 * `${REORDER_CLIENT_JS}\n reorderWire(list, function () { markDirty(); });`
 */
export const REORDER_CLIENT_JS = `
  // ── Reorder ↑/↓ — shared (shared/reorderControls.ts) ───────────────────────
  var REORDER_TPL = ${html.scriptString(new ReorderButtonsView(html).html({ item: ITEM_SLOT, index: 1, total: 3, attrs: ATTRS_SLOT }))};
  function reorderButtonsHtml(item, attrs) {
    return REORDER_TPL.split(${html.scriptString(ITEM_SLOT)}).join(item).split(${html.scriptString(ATTRS_SLOT)}).join(attrs || '');
  }
  function reorderPeers(item, cls) {
    var parent = item.parentElement;
    if (!parent) { return []; }
    return Array.from(parent.children).filter(function (c) { return c.classList.contains(cls); });
  }
  function reorderRefreshAll(root) {
    if (!root) { return; }
    root.querySelectorAll('.reorder-btn[data-reorder]').forEach(function (btn) {
      var cls = btn.dataset.reorder;
      var item = btn.closest('.' + cls);
      var peers = item ? reorderPeers(item, cls) : [];
      var i = peers.indexOf(item);
      var edge = btn.dataset.action === 'up' ? i <= 0 : i === peers.length - 1;
      if (edge) { btn.setAttribute('disabled', ''); } else { btn.removeAttribute('disabled'); }
    });
  }
  // Moves item one place among its same-class siblings; false at either end.
  function reorderMove(item, cls, dir) {
    var peers = reorderPeers(item, cls);
    var i = peers.indexOf(item);
    var j = dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= peers.length) { return false; }
    if (dir === 'up') { item.parentElement.insertBefore(item, peers[j]); }
    else { item.parentElement.insertBefore(peers[j], item); }
    return true;
  }
  function reorderWire(container, onMoved) {
    if (!container) { return; }
    container.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('.reorder-btn') : null;
      if (!btn || !btn.dataset.reorder || btn.hasAttribute('disabled')) { return; }
      var item = btn.closest('.' + btn.dataset.reorder);
      if (!item || !reorderMove(item, btn.dataset.reorder, btn.dataset.action)) { return; }
      reorderRefreshAll(container);
      if (onMoved) { onMoved(item); }
    });
    reorderRefreshAll(container);
  }
`;
