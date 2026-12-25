
  // ── Reorder ↑/↓ — shared (shared/reorderControls.ts) ───────────────────────
  var REORDER_TPL = "<button class=\"reorder-btn\" data-reorder=\"__REORDER_ITEM__\" data-action=\"up\"__REORDER_ATTRS__ title=\"Subir\" aria-label=\"Subir\">↑<\/button><button class=\"reorder-btn\" data-reorder=\"__REORDER_ITEM__\" data-action=\"down\"__REORDER_ATTRS__ title=\"Bajar\" aria-label=\"Bajar\">↓<\/button>";
  function reorderButtonsHtml(item, attrs) {
    return REORDER_TPL.split("__REORDER_ITEM__").join(item).split("__REORDER_ATTRS__").join(attrs || '');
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

  // Sub-sets and variable rows both reorder through the shared control; the
  // order on screen is the order collectPairs/collectHeadings post, so a move
  // here is a move in the file.
  function rowsChanged() { reorderRefreshAll(document.getElementById('vsfSubSets')); }
  reorderWire(document.getElementById('vsfSubSets'));

  function subSetGroups() { return Array.from(document.querySelectorAll('.subset-group')); }

  function collectPairs() {
    return subSetGroups().map(function (group) {
      var names  = Array.from(group.querySelectorAll('[data-role="name"]'));
      var values = Array.from(group.querySelectorAll('[data-role="value"]'));
      return names.map(function (el, i) { return [vkName(el.value), values[i].value]; });
    });
  }

  // One description per group, aligned like the headings. A hidden field (a
  // one-block set) posts '' — there is no heading line to keep it under.
  function collectDescriptions() {
    return subSetGroups().map(function (group) {
      var d = group.querySelector('[data-role="subset-desc"]');
      return d && !d.hidden ? d.value : '';
    });
  }

  // One heading per group, always — the panel takes them verbatim, so a
  // renamed or reordered-by-delete sub-set keeps the name the user sees.
  function collectHeadings() {
    return subSetGroups().map(function (group) {
      var h = group.querySelector('[data-role="heading"]');
      return h ? h.value : '';
    });
  }

  // ── Rename / delete ──────────────────────────────────────────────────────
  function wireSubSetControls(group) {
    var title  = group.querySelector('.subset-heading');
    var input  = group.querySelector('[data-role="heading"]');
    var rename = group.querySelector('.subset-rename');
    var del    = group.querySelector('.subset-delete');
    if (title && input && rename) {
      // Enter/blur keep a non-empty name; Escape restores the one shown
      // before. Emptying the name of the ONLY sub-set is the way back to a
      // one-block set: the title goes and the group becomes untitled (saved
      // without a heading). With others present a name is required, so an
      // emptied field restores instead. textContent only — the name is user text.
      function finish(keep) {
        if (input.hidden) { return; }
        var name = input.value.trim();
        if (keep && name) {
          title.textContent = name;
        } else if (keep && subSetGroups().length === 1) {
          title.remove(); rename.remove();
          input.value = ''; input.hidden = true;
          var desc = group.querySelector('[data-role="subset-desc"]');
          if (desc) { desc.hidden = true; }
          return;
        } else {
          input.value = title.textContent;
        }
        input.hidden = true; title.hidden = false; rename.hidden = false;
      }
      rename.addEventListener('click', function () {
        title.hidden = true; rename.hidden = true; input.hidden = false;
        input.focus();
        if (input.select) { input.select(); }
      });
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', function () { finish(true); });
    }
    if (del) {
      del.addEventListener('click', function () { group.remove(); rowsChanged(); });
    }
  }
  subSetGroups().forEach(wireSubSetControls);

  // ── Add sub-set ──────────────────────────────────────────────────────────
  // Built with createElement, not a markup string, so the script carries no
  // heading/table literal a whole-document scan would count.
  function el(tag, cls) { const e = document.createElement(tag); e.className = cls; return e; }
  document.querySelectorAll('.add-subset').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const container = document.getElementById('vsfSubSets');
      if (!container) { return; }
      // A one-block set hid its name field; with two sub-sets it needs one,
      // pre-filled with the same default the Variables pane gives it.
      subSetGroups().forEach(function (g) {
        var h = g.querySelector('[data-role="heading"]');
        if (h && !g.querySelector('.subset-heading')) {
          h.hidden = false;
          if (!h.value) { h.value = "Default"; }
          var d = g.querySelector('[data-role="subset-desc"]');
          if (d) { d.hidden = false; }
        }
      });
      const group = el('div', 'subset-group');
      const header = el('div', 'subset-header');
      const heading = el('input', 'form-input subset-heading-input');
      heading.setAttribute('data-role', 'heading');
      heading.setAttribute('placeholder', "Nombre del subconjunto");
      const del = el('button', 'subset-delete');
      del.setAttribute('title', "Eliminar subconjunto");
      del.setAttribute('aria-label', "Eliminar subconjunto");
      del.appendChild(el('span', 'codicon codicon-trash'));
      const desc = el('textarea', 'form-input form-textarea subset-desc');
      desc.setAttribute('data-role', 'subset-desc');
      desc.setAttribute('rows', '2');
      desc.setAttribute('placeholder', "Descripción (opcional)");
      const table = el('table', 'vars-table');
      table.appendChild(document.createElement('tbody'));
      const add = el('button', 'add-var-row');
      add.textContent = "Añadir variable";
      // Same ↑/↓ markup as the server's (shared template); a span keeps it one node.
      const arrows = el('span', 'reorder-slot');
      arrows.innerHTML = reorderButtonsHtml('subset-group');
      header.appendChild(heading);
      header.appendChild(arrows);
      header.appendChild(del);
      group.appendChild(header);
      group.appendChild(desc);
      group.appendChild(table);
      group.appendChild(add);
      container.appendChild(group);
      wireSubSetControls(group);
      wireAddVar();
      rowsChanged();
      heading.focus();
    });
  });

  // The name input holds only what follows the fixed VK- label. An empty row
  // stays '' (so validation still sees a missing name), and a pasted full
  // name is not doubled.
  function vkName(rest) {
    if (rest === '') { return ''; }
    return rest.indexOf("VK-") === 0 ? rest : "VK-" + rest;
  }

  // Tags are LIVE, not the render-time array: this used to post `tags: [...]`
  // baked in at build time, so a tag could never be added or removed — the
  // field rendered as decoration. Shared with the artifact form.

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function lbl(name) {
    const hint = name.indexOf('VK-') === 0 ? name.slice(3) : name;
    const j    = hint.split('_').join(' ').toLowerCase();
    return j.charAt(0).toUpperCase() + j.slice(1);
  }

  let tags = ["api","\"quoted\" & \u003ctag>"];
  function markDirty() { /* the var-set form tracks no dirty state */ }

  function renderTags() {
    const row = document.getElementById('tags-row');
    if (!row) { return; }
    const input = document.getElementById('tag-input');
    const chips = tags.map(function(t) {
      const safeTag = esc(t); // untrusted tag text — escape before it hits an attribute
      return '<span class="tag-chip">' + safeTag +
        '<button class="tag-remove" data-tag="' + safeTag + '" aria-label="' + "Quitar {0}".replace('{0}', safeTag) + '">\xd7</button>' +
        '</span>';
    }).join('');
    row.innerHTML = chips + (input ? input.outerHTML : '<input type="text" id="tag-input" class="tag-input" placeholder="' + "Añadir etiqueta…" + '">');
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

  renderTags();

  // ── Add / remove variable rows ───────────────────────────────────────────
  // Without these the form could only edit the values it was opened with — a
  // new set could never gain a second variable, and an unwanted row could
  // never go. Rows are built by the same markup the server paints, so a
  // round trip through collectPairs() sees no difference between them.
  function addRow(table) {
    const body = table.querySelector('tbody');
    if (!body) { return; }
    const tr = document.createElement('tr');
    tr.className = 'var-row';
    tr.innerHTML =
      '<td class="var-name"><div class="vk-name"><span class="vk-prefix" aria-hidden="true">VK-</span><input class="form-input var-input" data-role="name" aria-label="' + "Nombre de la variable" + '" value=""></div></td>' +
      '<td class="var-default"><input class="form-input var-input" data-role="value" value=""></td>' +
      '<td class="var-actions">' + reorderButtonsHtml('var-row') + '<button class="row-remove" title="' + "Quitar variable" + '" aria-label="' + "Quitar variable" + '"><span class="codicon codicon-trash" aria-hidden="true"></span></button></td>';
    body.appendChild(tr);
    wireRowRemove();
    rowsChanged();
    const added = tr.querySelector('[data-role="name"]');
    if (added) { added.focus(); }
  }

  function wireRowRemove() {
    document.querySelectorAll('.row-remove').forEach(function (btn) {
      if (btn.dataset.wired === '1') { return; }
      btn.dataset.wired = '1';
      btn.addEventListener('click', function () {
        const row = btn.closest('.var-row');
        if (row) { row.remove(); rowsChanged(); }
      });
    });
  }

  function wireAddVar() {
    document.querySelectorAll('.add-var-row').forEach(function (btn) {
      if (btn.dataset.wired === '1') { return; }
      btn.dataset.wired = '1';
      btn.addEventListener('click', function () {
        const group = btn.closest('.subset-group');
        const table = group ? group.querySelector('.vars-table') : null;
        if (table) { addRow(table); }
      });
    });
  }
  wireAddVar();
  wireRowRemove();

  document.getElementById('vsfCancel').addEventListener('click', function () {
    vscode.postMessage({ command: 'cancel' });
  });

  const errorEl = document.getElementById('vsfError');

  document.getElementById('vsfSave').addEventListener('click', function () {
    // Clear any reason left over from a prior rejected attempt so it cannot
    // linger over this fresh submission.
    errorEl.textContent = '';
    errorEl.hidden = true;
    vscode.postMessage({
      command: 'save',
      payload: {
        title: document.getElementById('vsfTitle').value,
        description: document.getElementById('vsfDescription').value,
        tags: tags.slice(),
        pairs: collectPairs(),
        headings: collectHeadings(),
        descriptions: collectDescriptions(),
      },
    });
  });

  window.addEventListener('message', function (event) {
    const msg = event.data;
    if (msg && msg.command === 'saveFailed') {
      // textContent only — never innerHTML. msg.reason is extension-authored
      // today, but this is the webview's inbound boundary regardless.
      errorEl.textContent = msg.reason;
      errorEl.hidden = false;
      vscode.postMessage({ command: 'saveFailedAck' });
    }
  });