
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function lbl(name) {
    const hint = name.indexOf('VK-') === 0 ? name.slice(3) : name;
    const j    = hint.split('_').join(' ').toLowerCase();
    return j.charAt(0).toUpperCase() + j.slice(1);
  }

  // ── Code-block client (Part 2) ──────────────────────────────────────────
  const codeWrapper = document.getElementById('codeWrapper');

  // Takes the wrapper so the form's per-block cards share it (one helper, one name).
  function extractCodeFrom(wrapper) {
    const rows = wrapper.querySelectorAll('.code-line-row');
    if (rows.length === 0) { return wrapper.textContent || ''; }
    const parts = [];
    rows.forEach(r => {
      const c = r.querySelector('.code-content');
      parts.push(c ? c.textContent : '');
    });
    return parts.join('\n');
  }
  const extractCode = () => extractCodeFrom(codeWrapper);

  // Opening and closing spellings both name one variable — the twin of
  // VK_TOKEN_RE in render.service.ts, bound to it by vk-closing-tag.test.ts.
  function vkWrap(html) {
    return html.replace(/&lt;(\/?)VK-([A-Za-z]\w*)&gt;/g, '<span class="vk-var">&lt;$1VK-$2&gt;</span>');
  }
  // An empty line renders a br: an empty inline span cannot hold a caret in Chromium.
  function renderRows(code) {
    const lines = code.split('\n');
    return lines.map(function (line, i) {
      return '<div class="code-line-row"><span class="line-number" contenteditable="false">' +
        (i + 1) + '</span><span class="code-content">' + (line ? vkWrap(esc(line)) : '<br>') + '</span></div>';
    }).join('');
  }

  // ── Caret offset (counted across all .code-content text + joining \n) ──
  // Offset of (node, off) within the wrapper's plain text; 0 when outside it.
  function offsetAt(wrapper, node, off) {
    if (!wrapper.contains(node)) { return 0; }
    if (node === wrapper) { return off === 0 ? 0 : extractCodeFrom(wrapper).length; }
    const rows = wrapper.querySelectorAll('.code-line-row');
    let offset = 0;
    for (let i = 0; i < rows.length; i++) {
      const c = rows[i].querySelector('.code-content');
      if (!c) { continue; }
      if (c.contains(node) || c === node) {
        const pre = document.createRange();
        pre.selectNodeContents(c);
        pre.setEnd(node, off);
        return offset + pre.toString().length;
      }
      offset += c.textContent.length + 1;
    }
    return offset;
  }
  function getCaretOffset() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) { return 0; }
    const range = sel.getRangeAt(0);
    return offsetAt(codeWrapper, range.endContainer, range.endOffset);
  }
  function setCaretOffset(wrapper, offset) {
    const rows = wrapper.querySelectorAll('.code-line-row');
    let remaining = offset;
    for (let i = 0; i < rows.length; i++) {
      const c = rows[i].querySelector('.code-content');
      if (!c) { continue; }
      const len = c.textContent.length;
      if (remaining <= len) { placeCaret(c, remaining); return; }
      remaining -= len + 1;
    }
    const last = rows[rows.length - 1] && rows[rows.length - 1].querySelector('.code-content');
    if (last) { placeCaret(last, last.textContent.length); }
  }
  function placeCaret(el, off) {
    let remaining = off, target = null, targetOffset = 0;
    (function walk(node) {
      if (target) { return; }
      if (node.nodeType === 3 /* TEXT_NODE */) {
        if (remaining <= node.length) { target = node; targetOffset = remaining; }
        else { remaining -= node.length; }
        return;
      }
      for (let i = 0; i < node.childNodes.length && !target; i++) { walk(node.childNodes[i]); }
    })(el);
    const range = document.createRange();
    if (target) { range.setStart(target, targetOffset); range.collapse(true); }
    // No text node: an empty line holds only a br — collapse before it, or Chromium moves the caret to a neighbour.
    else        { range.setStart(el, 0); range.collapse(true); }
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // ── Re-render on input (debounced) ────────────────────────────────────
  let renderTimer;
  function scheduleRender() {
    if (renderTimer) { clearTimeout(renderTimer); }
    renderTimer = setTimeout(function () {
      renderTimer = undefined;
      const code  = extractCode();
      const caret = getCaretOffset();
      codeWrapper.innerHTML = renderRows(code);
      setCaretOffset(codeWrapper, caret);
    }, 150);
  }
  codeWrapper.addEventListener('input', scheduleRender);
  // One insert path for Enter and paste: execCommand('insertText') splits a paragraph in
  // Chromium (a second .code-content per row, lost on re-render), so edit the text and re-render.
  function insertAtCaret(wrapper, text) {
    text = text.replace(/\r\n?/g, '\n');
    const code = extractCodeFrom(wrapper);
    const sel = window.getSelection();
    let start = 0, end = 0;
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      start = offsetAt(wrapper, r.startContainer, r.startOffset);
      end   = offsetAt(wrapper, r.endContainer, r.endOffset);
    }
    if (wrapper === codeWrapper && renderTimer) { clearTimeout(renderTimer); renderTimer = undefined; }
    wrapper.innerHTML = renderRows(code.slice(0, start) + text + code.slice(end));
    setCaretOffset(wrapper, start + text.length);
    wrapper.dispatchEvent(new Event('input', { bubbles: true }));
  }
  codeWrapper.addEventListener('keydown', function (ev) {
    // Ctrl/Cmd+Enter is the Insert shortcut; IME Enter commits a composition.
    if (ev.key !== 'Enter' || ev.isComposing || ev.ctrlKey || ev.metaKey) { return; }
    ev.preventDefault();
    insertAtCaret(codeWrapper, '\n');
  });
  codeWrapper.addEventListener('paste', function (ev) {
    ev.preventDefault();
    insertAtCaret(codeWrapper, (ev.clipboardData || window.clipboardData).getData('text/plain'));
  });

  // Bridge: expose the hooks the outer script needs.
  window.__codeBlock = {
    extractCode: extractCode,
    renderRows:  renderRows,
    flushPendingRender: function () {
      if (renderTimer) { clearTimeout(renderTimer); renderTimer = undefined; }
    },
    setCode: function (code) {
      codeWrapper.innerHTML = renderRows(code || '');
    },
  };


  // ── Form client (Phase 6b) ───────────────────────────────────────────────

  // ── State ────────────────────────────────────────────────────────────────
  let dirty = false;
  let savePending = false;
  const pendingConfirm = {};   // { removeBlock, deleteEntire, cancel }
  let tags = [];

  // ── Dirty tracking ───────────────────────────────────────────────────────
  function markDirty() {
    if (dirty) { return; }
    dirty = true;
    vscode.postMessage({ command: 'markDirty', dirty: true });
  }

  // ── Per-block code extraction ────────────────────────────────────────────
  // extractCodeFrom / renderRows / insertAtCaret come from CODE_BLOCK_CLIENT_JS.

  // ── Block area helpers ───────────────────────────────────────────────────
  const blocksArea = document.getElementById('blocks-area');
  const langMode   = blocksArea ? blocksArea.dataset.langMode : 'free';
  const defLang    = blocksArea ? (blocksArea.dataset.defaultLang || '') : '';
  const singular   = blocksArea ? (blocksArea.dataset.singular || 'block') : 'block';

  function allCards() {
    return Array.from(document.querySelectorAll('.block-card'));
  }

  function cardAt(blockIndex) {
    return document.querySelector('.block-card[data-block-index="' + blockIndex + '"]');
  }

  function codeWrapperInCard(card) {
    return card ? card.querySelector('.code-block-wrapper') : null;
  }

  // ── Code area event setup ────────────────────────────────────────────────
  function initCodeArea(wrapper, blockIndex) {
    let detectTimer;
    wrapper.addEventListener('input', function() {
      markDirty();
      if (detectTimer) { clearTimeout(detectTimer); }
      detectTimer = setTimeout(function() {
        detectTimer = undefined;
        vscode.postMessage({ command: 'detectVars', blockIndex: blockIndex, code: extractCodeFrom(wrapper) });
      }, 300);
    });
    // Card 0 is also #codeWrapper, so CODE_BLOCK_CLIENT_JS may already have handled it.
    wrapper.addEventListener('keydown', function(ev) {
      if (ev.defaultPrevented || ev.key !== 'Enter' || ev.isComposing || ev.ctrlKey || ev.metaKey) { return; }
      ev.preventDefault();
      insertAtCaret(wrapper, '\n');
    });
    wrapper.addEventListener('paste', function(ev) {
      if (ev.defaultPrevented) { return; }
      ev.preventDefault();
      insertAtCaret(wrapper, (ev.clipboardData || window.clipboardData).getData('text/plain'));
    });
  }

  function initAllCodeAreas() {
    // Single-block: window.__codeBlock already covers #codeWrapper.
    // Multi-block: init each card's wrapper by card DOM order = block index.
    // Every server-rendered card carries id="codeWrapper", so cards must be checked first.
    if (allCards().length > 0) {
      allCards().forEach(function(card, i) {
        const wrapper = codeWrapperInCard(card);
        if (wrapper) { initCodeArea(wrapper, i); }
      });
      return;
    }
    const single = document.getElementById('codeWrapper');
    if (single) {
      single.addEventListener('input', function() {
        markDirty();
        setTimeout(function() {
          vscode.postMessage({ command: 'detectVars', blockIndex: 0, code: extractCodeFrom(single) });
        }, 300);
      });
    }
  }

  // ── New block card HTML ──────────────────────────────────────────────────
  // Reorder buttons get their first/last disabling from reindexCards().
  function buildNewCardHtml(blockIndex) {
    const langSelHtml = buildNewLangSelectHtml(blockIndex);
    return '<div class="block-card" data-block-index="' + blockIndex + '">' +
      '<div class="card-header">' +
        '<input type="text" id="block-' + blockIndex + '-heading" class="block-heading-input" value="" data-block="' + blockIndex + '" placeholder="' + "Encabezado del bloque" + '">' +
        langSelHtml +
        reorderButtonsHtml('block-card', ' data-block="' + blockIndex + '"') +
        '<button class="remove-block-btn" data-block="' + blockIndex + '">×</button>' +
        '<button class="expand-editor-btn" data-block="' + blockIndex + '" title="' + "Abre este código en una pestaña completa del editor. Guarda allí para traer tus cambios al formulario." + '" aria-label="' + "Expandir bloque en el editor" + '">⤢</button>' +
        '<button class="expand-btn" data-block="' + blockIndex + '" aria-label="' + "Alternar bloque" + '">⎾</button>' +
      '</div>' +
      '<div class="card-body expanded" data-block="' + blockIndex + '">' +
        '<div class="field-row">' +
          '<label class="slabel" for="block-' + blockIndex + '-desc">' + "Descripción" + '</label>' +
          '<textarea id="block-' + blockIndex + '-desc" class="form-input form-textarea" data-block="' + blockIndex + '" rows="2" placeholder="' + "Descripción opcional del bloque" + '"></textarea>' +
        '</div>' +
        '<div class="block-code">' +
          '<div class="code-block-wrapper editable" contenteditable="true" spellcheck="false" data-lang="' + defLang + '"></div>' +
        '</div>' +
        '<div class="block-code-tools"><button class="clear-block-btn" data-block="' + blockIndex + '" title="' + "Borra todo el código de este bloque. Antes te pide confirmación." + '" aria-label="' + "Borrar el código de este bloque" + '">✕</button></div>' +
      '</div>' +
    '</div>';
  }

  function buildNewLangSelectHtml(blockIndex) {
    if (langMode === 'hidden') { return ''; }
    if (langMode === 'locked') {
      return '<select id="block-' + blockIndex + '-lang" class="lang-select" data-block="' + blockIndex + '" disabled>' +
        '<option value="' + defLang + '" selected>' + defLang + '</option>' +
      '</select>';
    }
    // Clone options from first existing select
    const firstSel = document.querySelector('.lang-select');
    if (!firstSel) { return ''; }
    const clone = firstSel.cloneNode(true);
    clone.id = 'block-' + blockIndex + '-lang';
    clone.dataset.block = String(blockIndex);
    Array.from(clone.options).forEach(function(opt) { opt.selected = opt.value === defLang; });
    return clone.outerHTML;
  }

  // ── Re-index cards after splice/reorder ──────────────────────────────────
  function reindexCards() {
    allCards().forEach(function(card, i) {
      card.dataset.blockIndex = String(i);
      card.querySelectorAll('[data-block]').forEach(function(el) { el.dataset.block = String(i); });
      const heading = card.querySelector('.block-heading-input');
      if (heading) { heading.id = 'block-' + i + '-heading'; }
      const langSel = card.querySelector('.lang-select');
      if (langSel) { langSel.id = 'block-' + i + '-lang'; }
      const desc = card.querySelector('.form-textarea');
      if (desc) { desc.id = 'block-' + i + '-desc'; }
    });
    reorderRefreshAll(blocksArea);
  }

  // ── Transition: single → multi-block ────────────────────────────────────
  function activateMultiBlock() {
    if (!blocksArea) { return; }
    blocksArea.classList.add('multi-block');
  }

  function deactivateMultiBlock() {
    if (!blocksArea) { return; }
    blocksArea.classList.remove('multi-block');
  }

  // ── Tag management ───────────────────────────────────────────────────────
  // Shared with the var-set form — THE one tag implementation (shared/tagsField.ts).
  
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

  
  // ── Block tools: code area, language, Clear ──────────────────────────────

  // Replaces one block's code area (blockUpdated / Clear). window.__codeBlock.setCode
  // always targets the *first* '#codeWrapper' (server-rendered cards all carry
  // that id), so it is only safe in single-block mode; a card's wrapper is
  // found by class/index. Both end in renderRows — no second render/escape.
  function setCodeForBlock(blockIndex, code) {
    if (allCards().length === 0) {
      window.__codeBlock.setCode(code);
      return;
    }
    const wrapper = codeWrapperInCard(cardAt(blockIndex));
    if (wrapper) { wrapper.innerHTML = renderRows(code || ''); }
  }

  // Free mode only: select the language, adding it as an option when the list
  // lacks it. createElement + textContent: a language is text, never markup.
  function setLangForBlock(blockIndex, lang) {
    if (langMode !== 'free') { return; }
    const card = cardAt(blockIndex);
    const sel = card ? card.querySelector('.lang-select') : document.getElementById('block-0-lang');
    if (!sel) { return; }
    if (!Array.from(sel.children).some(function(o) { return o.value === lang; })) {
      const opt = document.createElement('option');
      opt.value = lang;
      opt.textContent = lang;
      sel.appendChild(opt);
    }
    sel.value = lang;
  }

  /** The scratch tab saved: new code, and the language only if the user changed it there. */
  function onBlockUpdated(msg) {
    setCodeForBlock(msg.index, msg.code);
    if (typeof msg.language === 'string') { setLangForBlock(msg.index, msg.language); }
    markDirty();
    // An innerHTML set fires no 'input', so detection is asked for here.
    vscode.postMessage({ command: 'detectVars', blockIndex: msg.index, code: msg.code });
  }

  /** Clear clicked: an empty block has nothing to lose, so no confirm round trip. */
  function requestClear(i) {
    const b = extractModel().blocks[i];
    if (b && b.code) { vscode.postMessage({ command: 'clearBlock', index: i }); }
  }

  /** Host confirmed. No detectVars: re-detection would keep the typed defaults as orphans. */
  function onClearConfirmed(msg) {
    if (!msg.confirmed) { return; }
    setCodeForBlock(msg.index, '');
    renderVarsSection(msg.index, []);
    markDirty();
  }

  /**
   * First "add block" on a single inline block: the inline block becomes card 0,
   * so extractModel() (which reads cards once any exist) keeps its code, language
   * and variables. The live '.block-code' node and the vars section are moved,
   * not rebuilt, so the code area keeps its listeners and typed text.
   */
  function convertInlineToCard() {
    const inline = blocksArea ? blocksArea.querySelector('.block') : null;
    if (!inline) { return; }
    const tmp = document.createElement('div');
    tmp.innerHTML = buildNewCardHtml(0);
    const card = tmp.firstElementChild;
    const inlineSel = inline.querySelector('.lang-select');
    const cardSel = card.querySelector('.lang-select');
    if (inlineSel && cardSel) { cardSel.value = inlineSel.value; }
    const freshCode = card.querySelector('.block-code');
    freshCode.parentElement.insertBefore(inline.querySelector('.block-code'), freshCode);
    freshCode.remove();
    const vars = inline.querySelector('.vars-section');
    if (vars) { card.querySelector('.card-body').appendChild(vars); }
    blocksArea.insertBefore(card, inline);
    inline.remove();
    activateMultiBlock();
    reindexCards();
  }


  // ── Name validation ──────────────────────────────────────────────────────
  const titleInput = document.getElementById('title');
  const nameError  = document.getElementById('name-error') || (function() {
    const el = document.createElement('div');
    el.id = 'name-error';
    el.className = 'field-error';
    el.style.display = 'none';
    if (titleInput && titleInput.parentNode) { titleInput.parentNode.insertBefore(el, titleInput.nextSibling); }
    return el;
  })();

  let validateTimer;
  if (titleInput) {
    titleInput.addEventListener('input', markDirty);
    titleInput.addEventListener('blur', function() {
      if (validateTimer) { clearTimeout(validateTimer); }
      validateTimer = setTimeout(function() {
        validateTimer = undefined;
        vscode.postMessage({ command: 'validateName', name: titleInput.value });
      }, 200);
    });
  }

  // Type-specific frontmatter inputs: extension (template), provider/model/
  // version (agent). Only the active type's inputs exist in the DOM; the rest
  // are null. One list drives both the dirty listeners and extractModel below,
  // so a new type-specific key is a single-line change here.
  const TYPE_FIELD_IDS = ['extension', 'target', 'provider', 'model', 'version'];

  TYPE_FIELD_IDS.forEach(function(id) {
    const el = document.getElementById(id);
    if (el) { el.addEventListener('input', markDirty); }
  });

  /** Trimmed value of a type-specific input, or '' when absent for this type. */
  function readTypeField(id) {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  }

  // ── Model extraction ─────────────────────────────────────────────────────
  function extractModel() {
    const type      = blocksArea ? (blocksArea.dataset.type || 'Snippet') : 'Snippet';
    const title     = titleInput ? titleInput.value : '';
    const descEl    = document.getElementById('description');
    const desc      = descEl ? descEl.value : '';
    // Type-specific keys — '' whenever the input is absent for this type.
    const extension = readTypeField('extension');
    const target    = readTypeField('target');
    const provider  = readTypeField('provider');
    const model     = readTypeField('model');
    const version   = readTypeField('version');
    const blockEls  = allCards();
    let blocks;
    if (blockEls.length === 0) {
      // single-block (inline, no cards)
      const wrapper = document.getElementById('codeWrapper');
      const langSel = document.getElementById('block-0-lang');
      blocks = [{
        heading:     '',
        description: '',
        language:    langSel ? langSel.value : defLang,
        code:        wrapper ? extractCodeFrom(wrapper) : '',
        vars:        extractVarsForBlock(0),
      }];
    } else {
      blocks = blockEls.map(function(card, i) {
        const headingEl = card.querySelector('.block-heading-input');
        const descEl2   = card.querySelector('.form-textarea');
        const langEl    = card.querySelector('.lang-select');
        const wrapper   = codeWrapperInCard(card);
        return {
          heading:     headingEl ? headingEl.value : '',
          description: descEl2  ? descEl2.value  : '',
          language:    langEl   ? langEl.value   : defLang,
          code:        wrapper  ? extractCodeFrom(wrapper) : '',
          vars:        extractVarsForBlock(i),
        };
      });
    }
    return { artifactType: type, title: title, description: desc, extension: extension, target: target, provider: provider, model: model, version: version, tags: tags.slice(), blocks: blocks };
  }

  function extractVarsForBlock(blockIndex) {
    const rows = document.querySelectorAll('.var-row[data-block="' + blockIndex + '"]');
    const vars = [];
    rows.forEach(function(row) {
      const name  = row.dataset.var || '';
      const input = row.querySelector('.var-input');
      vars.push({ name: name, defaultValue: input ? input.value : '' });
    });
    return vars;
  }

  // ── §3.7 Client-side validation ──────────────────────────────────────────
  function validateForSave(model) {
    const errors = [];
    if (!model.title.trim()) { errors.push({ field: 'title', msg: "El título es obligatorio." }); }
    const hasCode = model.blocks.some(function(b) { return b.code.trim().length > 0; });
    if (!hasCode) { errors.push({ field: 'blocks', msg: "Al menos un bloque debe tener código." }); }
    if (model.blocks.length > 1) {
      const allHeadings = model.blocks.every(function(b) { return b.heading.trim().length > 0; });
      if (!allHeadings) { errors.push({ field: 'headings', msg: "Cada bloque debe tener un encabezado." }); }
    }
    return errors;
  }

  function showValidationErrors(errors) {
    const saveError = document.getElementById('save-error') || (function() {
      const el = document.createElement('div');
      el.id = 'save-error';
      el.className = 'field-error';
      const footer = document.querySelector('.form-footer');
      if (footer) { footer.insertBefore(el, footer.firstChild); }
      return el;
    })();
    if (errors.length === 0) { saveError.style.display = 'none'; saveError.textContent = ''; return; }
    saveError.style.display = '';
    saveError.textContent = errors.map(function(e) { return e.msg; }).join(' ');
    if (nameError && errors.some(function(e) { return e.field === 'title'; })) {
      nameError.style.display = '';
      nameError.textContent = "El título es obligatorio.";
    }
  }

  // ── Message dispatcher ───────────────────────────────────────────────────
  window.addEventListener('message', function(event) {
    const msg = event.data;
    switch (msg.command) {
      case 'nameValidation': {
        if (!nameError) { break; }
        if (msg.ok) { nameError.style.display = 'none'; nameError.textContent = ''; }
        else { nameError.style.display = ''; nameError.textContent = msg.reason || "Nombre no válido."; }
        break;
      }
      case 'varsDetected': {
        mergeVarsDetected(msg.blockIndex, msg.vars || []);
        break;
      }
      case 'saveResult': {
        savePending = false;
        const saveBtn = document.getElementById('save-btn');
        if (saveBtn) { saveBtn.removeAttribute('disabled'); }
        if (!msg.ok && msg.error) {
          showValidationErrors([{ field: 'save', msg: msg.error }]);
        }
        break;
      }
      case 'removeBlockConfirmed': {
        if (!msg.confirmed) { break; }
        const card = cardAt(msg.blockIndex);
        if (card) { card.remove(); }
        if (allCards().length === 1) { deactivateMultiBlock(); }
        reindexCards();
        break;
      }
      case 'deleteEntireConfirmed': {
        if (msg.confirmed) { vscode.postMessage({ command: 'cancel', dirty: false }); }
        break;
      }
      case 'cancelConfirmed': {
        if (msg.confirmed) { vscode.postMessage({ command: 'cancel', dirty: false }); }
        break;
      }
      case 'blockUpdated': {
        onBlockUpdated(msg);
        break;
      }
      case 'clearBlockConfirmed': {
        onClearConfirmed(msg);
        break;
      }
    }
  });

  function mergeVarsDetected(blockIndex, detectedVars) {
    // Preserve existing typed defaults; add new detected names; orphans kept.
    const existing = {};
    document.querySelectorAll('.var-row[data-block="' + blockIndex + '"]').forEach(function(row) {
      const input = row.querySelector('.var-input');
      existing[row.dataset.var || ''] = input ? input.value : '';
    });
    const merged = detectedVars.map(function(v) {
      return { name: v.name, defaultValue: existing[v.name] !== undefined ? existing[v.name] : '' };
    });
    // Keep orphans with non-empty defaults
    Object.keys(existing).forEach(function(name) {
      const inCode = detectedVars.some(function(v) { return v.name === name; });
      if (!inCode && existing[name]) { merged.push({ name: name, defaultValue: existing[name] }); }
    });
    renderVarsSection(blockIndex, merged);
  }

  function renderVarsSection(blockIndex, vars) {
    const container = blockIndex === 0 && !document.querySelector('.block-card')
      ? document.querySelector('.block')
      : cardAt(blockIndex);
    if (!container) { return; }
    let varsSec = container.querySelector('.vars-section');
    if (!varsSec) {
      varsSec = document.createElement('div');
      varsSec.className = 'vars-section';
      const codeDiv = container.querySelector('.block-code');
      if (codeDiv && codeDiv.parentNode) { codeDiv.parentNode.insertBefore(varsSec, codeDiv.nextSibling); }
      else { container.appendChild(varsSec); }
    }
    if (vars.length === 0) { varsSec.innerHTML = ''; varsSec.style.display = 'none'; return; }
    varsSec.style.display = '';
    const rows = vars.map(function(v) {
      // esc() is mandatory here: v.name/v.defaultValue come from vault-file
      // content re-parsed after a save round-trip (fileUpdated), so they are
      // untrusted input crossing the webview boundary — an unescaped quote
      // would break out of the data-var/value attributes.
      const safeName = esc(v.name);
      return '<tr class="var-row" data-var="' + safeName + '" data-block="' + blockIndex + '">' +
        '<td class="var-name">' + esc(lbl(v.name)) + '</td>' +
        '<td class="var-default">' +
          '<input type="text" class="var-input" data-var="' + safeName + '" data-block="' + blockIndex + '" value="' + esc(v.defaultValue) + '" placeholder="' + "Valor predeterminado" + '">' +
        '</td></tr>';
    }).join('');
    varsSec.innerHTML = '<div class="slabel">' + "Variables" + '</div><table class="vars-table"><tbody>' + rows + '</tbody></table>';
  }

  // ── Button wiring ────────────────────────────────────────────────────────
  function wireButtons() {
    // Save
    const saveBtn = document.getElementById('save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', function() {
        if (savePending) { return; }
        const model  = extractModel();
        const errors = validateForSave(model);
        if (errors.length > 0) { showValidationErrors(errors); return; }
        showValidationErrors([]);
        savePending = true;
        saveBtn.setAttribute('disabled', '');
        vscode.postMessage({ command: 'save', model: model });
      });
    }

    // Cancel
    const cancelBtn = document.getElementById('cancel-btn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function() {
        vscode.postMessage({ command: 'cancel', dirty: dirty });
      });
    }

    // Delete entire
    const deleteBtn = document.getElementById('delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', function() {
        vscode.postMessage({ command: 'deleteEntire' });
      });
    }

    // Add block
    const addBtn = document.getElementById('add-block-btn');
    if (addBtn) {
      addBtn.addEventListener('click', function() {
        if (allCards().length === 0) { convertInlineToCard(); }
        const newIndex = allCards().length;
        const newHtml  = buildNewCardHtml(newIndex);
        const tmp      = document.createElement('div');
        tmp.innerHTML  = newHtml;
        const newCard  = tmp.firstElementChild;
        if (blocksArea && newCard) {
          blocksArea.appendChild(newCard);
          reindexCards();
          const wrapper = codeWrapperInCard(newCard);
          if (wrapper) { initCodeArea(wrapper, newIndex); }
          const headingInput = newCard.querySelector('.block-heading-input');
          if (headingInput) { headingInput.focus(); }
          markDirty();
          vscode.postMessage({ command: 'addBlock' });
        }
      });
    }

    // Reorder: the shared control moves the card; re-index so every
    // data-block (remove, expand, lang) follows its card.
    reorderWire(blocksArea, function () { reindexCards(); markDirty(); });

    // Remove block (delegated on blocksArea)
    if (blocksArea) {
      blocksArea.addEventListener('click', function(ev) {
        const target = ev.target;
        if (!target) { return; }
        if (target.classList.contains('remove-block-btn')) {
          const blockIndex = parseInt(target.dataset.block || '0', 10);
          vscode.postMessage({ command: 'removeBlock', blockIndex: blockIndex });
        }
        if (target.classList.contains('expand-btn')) {
          const blockIndex = parseInt(target.dataset.block || '0', 10);
          const card = cardAt(blockIndex);
          if (card) {
            const body = card.querySelector('.card-body');
            if (body) { body.classList.toggle('expanded'); }
          }
        }
        if (target.classList.contains('expand-editor-btn')) {
          const blockIndex = parseInt(target.dataset.block || '0', 10);
          const b = extractModel().blocks[blockIndex];
          if (b) { vscode.postMessage({ command: 'expandBlock', index: blockIndex, code: b.code, language: b.language, heading: b.heading }); }
        }
        if (target.classList.contains('clear-block-btn')) {
          requestClear(parseInt(target.dataset.block || '0', 10));
        }
      });
    }

    // Wire any input change → dirty
    document.querySelectorAll('.form-input, .form-textarea, .lang-select, .block-heading-input').forEach(function(el) {
      el.addEventListener('input', markDirty);
      el.addEventListener('change', markDirty);
    });
  }

  // ── Initialise ───────────────────────────────────────────────────────────
  // Read initial tags from existing chips in the DOM
  document.querySelectorAll('.tag-chip').forEach(function(chip) {
    const btn = chip.querySelector('.tag-remove');
    if (btn && btn.dataset.tag) { tags.push(btn.dataset.tag); }
  });
  wireTagInput();
  wireButtons();
  initAllCodeAreas();
