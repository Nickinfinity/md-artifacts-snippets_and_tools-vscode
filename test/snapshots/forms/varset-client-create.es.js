// Create mode has fixed rows — nothing to reorder.
  function rowsChanged() { /* no reorder controls in create mode */ }

  function collectPairs() {
    var names  = Array.from(document.querySelectorAll('[data-role="name"]'));
    var values = Array.from(document.querySelectorAll('[data-role="value"]'));
    return names.map(function (el, i) { return [vkName(el.value), values[i].value]; });
  }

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