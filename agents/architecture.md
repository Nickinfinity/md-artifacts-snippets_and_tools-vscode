# Architecture

> **This page describes the tree as it is.** Much of it still consists of functions. The plan
> `engine-3-oop` turns all of it into classes and updates this page when they land. Write new
> code by the Design rules of [`AGENTS.md`](../AGENTS.md), not by copying a function below.

How the extension is put together: folders, activation, the picker, the main pane and its webview transport, the pane resize, and the edit/create form. Part of [`AGENTS.md`](../AGENTS.md) — read it first.

## Folder Structure

```
src/
├── extension.ts                      # Entry point — activate() / deactivate()
├── commands/
│   ├── openSettings.command.ts       # Registers md-artifacts.settings
│   ├── insert.command.ts             # One insert command per artifact (loop over ARTIFACTS)
│   ├── create.command.ts             # Create-artifact flow + editor-selection capture
│   ├── capture/                      # One capture function per surface, vscode-free
│   │   └── editor.capture.ts · terminal.capture.ts · explorer.capture.ts
│   ├── create-from-surface.command.ts   # Derived create-command registration (mirrors insert.command.ts)
│   ├── variables.command.ts (+ .command.helpers · .confirm.helpers)  # Variables CRUD commands + confirmations
│   ├── variables-add-blank.command.ts  # Blank set's "Add…" (Variable or Sub-set)
│   ├── variables-meta.command.ts     # Edit Description… / Edit Tags… (pane)
│   ├── variables-info.command.ts     # View Info — the Variables adapter for the info popup
│   ├── var-name-prompt.helpers.ts    # Pane prompts with the fixed VK- prefix
│   └── variables-apply.command.ts · variables-search.command.ts
├── app/
│   ├── snippets-app.ts               # THE Composition Root — builds the package's client, registers everything, starts
│   ├── bridge.ts                     # Scaffolding: old function names over the app's objects (no new users)
│   ├── bridge.services.ts            # Scaffolding: the same for the objects that need no connection
│   └── snippets-messages.ts          # Texts of the error codes this extension raises itself
├── ports/                            # What a feature class takes instead of vscode: input · choice · collision · clipboard · terminals · commands · document opener
├── kinds/
│   ├── kind-presenter.ts             # THE ARTIFACTS reader — getEntry, getAllTypes, getFormConfig…
│   └── context-keys.ts               # THE `md-artifacts.*` context keys
├── notes/
│   ├── note-mapper.ts                # The package's Note → ParsedArtifactFile (path checked by VaultPlaces)
│   └── form-model-mapper.ts          # Form values ↔ NoteDraft (hands back the read's layout / paths)
├── variables/
│   ├── variables-store.ts            # The one cache over vars.list
│   └── var-set-mapper.ts             # Variables row → parsed file, its shape, sub-sets, edit payload
├── delivery/                         # What happens to a previewed note
│   ├── delivery-action.ts · delivery-flow.ts  # DeliveryAction (Strategy); DeliveryFlow: render → warnings → deliver
│   ├── insert-at-cursor.ts · copy-to-clipboard.ts · send-to-terminal.ts  # The three actions; the last is THE terminal sink
│   ├── create-file.ts · output-file-name.ts   # Create File, and the name it proposes (goes with engine 3.0)
│   ├── destination-picker.ts · folder-browser.ts  # Where a file goes; folder names and containment
│   └── block-locator.ts · variables-snapshot.ts   # Which block a reference means; the values the page sent
├── preview/                          # The open preview: views, staged edits, variable sets — table under Architecture
├── settings/settings-store.ts        # THE settings reader and writer
├── shared/
│   ├── vault-places.ts               # Paths the engine sends → checked places in the vault
│   ├── variable-mapper.ts            # Structured default value → empty text, for every mapper
│   ├── code-highlighter.ts           # renderCode(Rows)Html (hljs), label + THE `<VK-xxx>` token syntax — VK_TOKEN_RE
│   ├── scratch-files.ts              # THE temp edit files (extension storage, O-10) + slug for their names
│   ├── scratch-editor.ts             # One temp file open beside a panel (first user: BlockEditSession)
│   ├── pane-focus.ts                 # Lends the focus to the side bar for a resize
│   ├── pane-width-controller.ts      # THE pane-resize rule — closed-loop widen, equal-and-opposite restore
│   ├── html-part.ts                  # HtmlPart — a piece of markup a view takes by constructor
│   ├── tags-field-view.ts · tags-field.clientJs.ts · reorder-buttons-view.ts · reorder.clientJs.ts  # shared form controls
│   └── pane-layout.ts                # THE pane bounds — steps, variables height, varsHeightCss
├── ui/
│   ├── views/                        # The activity-bar surfaces (WebviewView-based, not TreeDataProvider)
│   │   ├── mainView.provider.ts      # THE main pane — WebviewViewProvider, idle ⇄ preview modes
│   │   ├── mainView.render.ts        # buildCreateItems · renderIdleHtml (pure)
│   │   ├── mainView.preview.ts       # preview mode — picks one of the views of src/preview/
│   │   ├── variablesView.provider.ts # Variables tree (file → sub-set → var)
│   │   └── createIndexRunner.ts      # Batch write of a create-flow-generated index
│   ├── panels/
│   │   ├── artifactPicker.panel.ts   # Re-export shim (back-compat for insert.command.ts)
│   │   ├── artifactPicker/           # Parts table under Architecture. navigator ·
│   │   │                             # preview(.clientJs/.helpers/.actions) ·
│   │   │                             # multiIndex · webviewSnippets · shared
│   │   │                             # (+ *.helpers.ts siblings)
│   │   ├── artifactForm/             # panel(.helpers) · form.html · form.blocks ·
│   │   │                             # form.clientJs · form.helpers · blockExpand · shared
│   │   ├── varsetForm/               # Variable Set editor: render · subsets (sub-set groups + edit script) · panel
│   │   ├── infoPanel/                # View Info popup — infoPanel.ts (open/reuse) · infoPanel.render.ts (pure, no script)
│   │   └── settings.panel.ts
│   ├── base.css                      # Global reset + bare h1/hr/button — EVERY panel links this
│   ├── main-view.css                 # Narrow-pane layout overrides for the sidebar preview
│   ├── codicon.css · codicon.ttf     # Vendored @vscode/codicons — see "Two runtime dependencies" in packaging.md
│   └── settings.css · picker.css · form.css · hljs.css · code-block.css · varset.css
├── types/
│   ├── constants.ts                  # ARTIFACTS, pane sizes, Variables row actions
│   ├── parsed-artifact.types.ts      # ArtifactType union, ParsedArtifactFile, ParsedBlock, ParsedVar
│   ├── multi-index.types.ts          # IndexStep · IndexPlan · DestCandidate · CarryOver · BatchOutcome
│   ├── info.types.ts                 # InfoModel — what a View Info popup shows (artifact-agnostic)
│   └── artifact.types.ts · artifact-form.types.ts (CaptureResult) · varset.types.ts
├── features/ · providers/            # (empty) reserved
media/md-artifacts.svg          # Activity-bar container icon — replaceable, referenced by path only
test/                                 # fixtures/ (engine/op-cases, engine/recorded) + snapshots/form-html
├── snapshots/varset/*.md             # Byte-exact var-set emission goldens — NEVER edit
├── snapshots/form-html/*.html        # Form-panel HTML snapshots
└── drift guards: language-consistency · frontmatter-keys · constants · webview-snippets ·
                  package-create-menus · create-path-dry
```

---

## Architecture

### Activation flow (`src/app/snippets-app.ts`)

`SnippetsApp`, started by `extension.ts`, goes through three steps:

1. **build** — log, engine client (lazy: the first request starts the process), error texts,
   vault, watcher, prompts, then `connectBridge`, before any view can ask for the engine.
2. **register** — commands, the main pane, the Variables tree with its commands, then the
   watcher's listener, so the first vault change is not missed.
3. **start** — asks the engine for the current vault (an error is shown, never thrown: a throw
   would dispose every command), selects it, then **awaits** `refreshVaultContext()`. Without
   the await the context keys land late and the first right-click shows no items. Without a
   vault the Settings panel opens.

### Settings panel (`src/ui/panels/settings.panel.ts`)

On folder pick the panel asks the **engine**: `vault.inspect` (is it an Obsidian
vault, which type directories exist) → `vault.select { createDefaults: true }`
(the engine creates the `default: true` directories and persists the vault in
**its own** machine config — Settings Sync no longer carries it, E-8). Type
toggles are `types.set_enabled` (stored in `<vault>/.mda/config.toml`); toggling
off only disables — the engine never deletes a directory (V-11). The panel's own
`mdArtifacts.*` writes are the `mainPane.*` numbers (`SettingsStore.set` refuses
any other key); the other programmatic writer is its
`setVariablesHeightFraction`, beside its reader. Those two are the whole set;
nothing else may call `update()` on the section.

### Artifact picker (`src/ui/panels/artifactPicker/`)

The legacy `artifactPicker.panel.ts` is a 1-line re-export shim kept for
back-compat with `commands/insert.command.ts`.

| File | Owns |
|---|---|
| `navigator.ts` (+ `.helpers.ts`) | `ArtifactNavigator`, `openArtifactPicker`, parse cache, hierarchical browsing, accept/active routing |
| `preview.ts` | `PreviewPanelController` — popup lifecycle + message routing, **including the full-edit flow** (`handleFullEdit`, `'fullEdit'` message): the real `.md` opens in an editor tab, save → `fileUpdated`, change (500 ms) → `updateVars`. There is no `fullEditor.ts`; an earlier version of this table listed one. **Controller only.** |
| `preview.clientJs.ts` | `PREVIEW_CLIENT_JS` — the popup's webview-side script |
| `webviewSnippets.ts` | `WEBVIEW_ESC_LBL_JS` — shared client-JS `esc`/`lbl` |
| `shared.ts` | Single `out` OutputChannel, and `pickerLog`, the same channel as a `LogSink` |

The classes the preview stands on are in `src/preview/`:

| File | Owns |
|---|---|
| `preview-view.ts` · `multi-block-preview-view.ts` · `empty-preview-view.ts` | The three pages, over the frame of `read-only-page-view.ts` where there is no script |
| `code-block-view.ts` · `code-block.clientJs.ts` | `CodeBlockView`, the editable code area, and `CODE_BLOCK_CLIENT_JS` (caret preservation, debounced re-render, paste/Enter intercept), which carries `WEBVIEW_ESC_LBL_JS` |
| `block-writer.ts` | `BlockWriter` — the only write of a block's code, and the re-read after it |
| `staged-edit.ts` · `block-edit-session.ts` | `StagedEdit`, code edited but not written, and Overwrite · `BlockEditSession`, one block in a temp file |
| `var-set-panel.ts` · `var-set-diff-view.ts` | `VarSetPanel`, apply and save as a Variable Set · its diff |
| `variable-sources.ts` · `preview-width.ts` · `batch-gate.ts` | The `from:` badges · the pane measures · the wait of a multi-block run |
| `preview-target.ts` | Which open preview takes a Variable Set |

`openArtifactPicker(dir, name)` validates the vault and artifact directory, then hands off to `ArtifactNavigator.run()`. There is no WebviewPanel — the entire picker is a `vscode.QuickPick`.

**Controller composition — callback bags, never reaching inward.**
`ArtifactNavigator` constructs `PreviewPanelController` with
`{ extensionUri, rootFs, targetEditor, setCache, onDispose, closePicker }`;
that controller owns `FullEditController` with
`{ rootFs, getCurrentArtifact, setCurrentArtifact, setCache, postMessage }`.
The full-editor never touches the navigator. `parseCache` lives on the
navigator; others write through `setCache`. Keep the rule (never reach inward), but
new classes take their collaborators as **interfaces in the constructor**, built by
the Composition Root (`AGENTS.md`, Design rules), not as a bag of callbacks.

**Client-script assembly.** `PreviewView` injects
`CodeBlockView.html({ code, language })` and concatenates the client
scripts inside **one** outer IIFE, so they share the single
`acquireVsCodeApi()` — which may be called **once per webview**.

**Non-obvious invariants** (per-method detail is in each file's JSDoc — read the
source rather than a second copy of it here):
- `onDidChangeActive` is debounced 120 ms; the code area re-renders locally in
  the webview on a 150 ms debounce with **no** round-trip to the extension.
- `CODE_BLOCK_CLIENT_JS` exposes
  `window.__codeBlock = { extractCode, renderRows, flushPendingRender, setCode }`.
  Insert must call `flushPendingRender()` **before** `extractCode()`, or it reads
  stale text.
- `FullEditController.teardown()` **must** run before `panel.dispose()`, or the
  watchers post into a disposed webview.

**Code preview rendering (`src/shared/code-highlighter.ts`):**
- `renderCodeHtml(code, fenceLang?)` returns a full `.code-block-wrapper` block;
  `renderCodeRowsHtml` returns only the inner rows — use it when the caller
  supplies its own wrapper (the editable code area) to avoid double-nesting.
- One `.code-line-row` per line → `.line-number` (`contenteditable="false"`, so
  it survives an editable wrapper) + `.code-content` (`pre-wrap`/`break-all`,
  no horizontal scroll).
- `<VK-xxx>` tokens are protected from hljs splitting via `__VK0__` placeholders
  before highlighting, then restored as `.vk-var` spans after.
- All colours use VS Code CSS variables, so light/dark work automatically.

**Small owners:** `NoteMapper.blockAsArtifact`
(ParsedBlock → ParsedArtifactFile) · `labelForVar` (`CodeHighlighter.label`, **canonical** — the `WEBVIEW_ESC_LBL_JS` twin is
test-pinned to it) ·
`buildItem` / `relFsPath` (`navigator.helpers.ts`).

**Two variable-name conventions — do not conflate:**
- QuickPick descriptions strip the `VK-` prefix **only**: `VK-api_key` → `api_key`.
- Preview/form labels apply full `labelForVar`: `VK-api_key` → `Api key`.

**Insert-time var resolution is three-tier:** user input → `v.defaultValue` →
otherwise the `<VK-xxx>` token is left in the output literally.

### The main pane (`src/ui/views/mainView.*.ts`)

`MainViewProvider` (`mainView.provider.ts`) is a `vscode.WebviewViewProvider`
registered against the activity-bar container, **not** a `TreeDataProvider` —
one webview with two render modes, `idle` and `preview`, so the pane keeps its
content across a mode switch instead of being torn down and rebuilt.

- `idle` — `buildCreateItems()` / `renderIdleHtml()` (`mainView.render.ts`, both
  pure) list one row per create-form-enabled `ArtifactType`, sourced from
  `getCreateFormTypes()`. A row click posts `{ command: 'createType', type }`;
  `resolveCreateCommandId` gates it against the same list the rows were built
  from, so a type can never be clickable here without also being a valid
  target — a per-type fact the pane needs is a new `KindPresenter`
  method, never a branch in this file.
- `preview` — `renderMainViewPreviewHtml()` (`mainView.preview.ts`) dispatches to
  `PreviewView` / `MultiBlockPreviewView` / `EmptyPreviewView` — no
  second renderer, no second client script. This pane is now the **sole**
  preview host: `createWebviewPanel` no longer appears anywhere under
  `src/ui/panels/artifactPicker/`.

Extension→pane transport goes through the package's `WebviewChannel`. It exists because a
`WebviewView` breaks assumptions a `WebviewPanel`-based popup could make for
free — four constraints, each a named fact so the next person does not
rediscover one through a silently dropped message:

- **H1 — you cannot post to a hidden view, even with `retainContextWhenHidden`.**
  The `@types/vscode` typings **contradict themselves** here: the generic
  `Webview.postMessage` doc says a hidden webview with `retainContextWhenHidden`
  still receives messages, but the doc inside `registerWebviewViewProvider`'s own
  `webviewOptions` — the API this pane actually uses — says the opposite, adding
  that such a view's scripts are suspended; `WebviewPanelOptions` documents the
  same restriction for panels. The option-specific doc governs. This was
  litigated once during review and the finding was withdrawn; do not re-open it.
  `WebviewChannel.post()` queues while hidden and flushes on visible, last-write-wins
  per `command` (except `QUEUE_AS_EVENTS` in `navigator.ts`, which queue in arrival order
  because each is a distinct fact rather than a state snapshot). Guard: the package's
  `webview-channel.test.ts`.
- **H2 — hiding a view disposes it, and disposed ≠ cancelled.** A `WebviewView`
  fires `onDidDispose` on a mere sidebar hide, not only on a real end. The channel
  lets go of the view and keeps its queue for the next one. The batch aborts in
  `preview.ts`'s `dispose()` — `this.batch.settle({ kind: 'aborted' })` — reached from
  cancel, insert, `handleCreateFile` and the navigator's hide/dispose path: a hide parks
  a run rather than cancelling it.
- **H3 — `resolveWebviewView` fires lazily, on first reveal.** `executeCommand('<viewId>.focus')`
  settles when the *reveal* completes, not when the provider callback runs, so
  revealing and immediately posting is a race. `ensureView()` (`mainView.preview.ts`)
  awaits `focus()` and then re-checks resolution, throwing rather than silently
  posting into a view that never resolved. `ensureView` also reveals a view that
  is resolved but hidden (`retainContextWhenHidden` keeps it resolved behind
  another container) — `visible()` on `ViewTarget` (W-UI c). Guard: `test/main-view-integration.test.ts`.
- **H4 — a sidebar pane is ~300px wide against an editor column's ~800px.**
  `main-view.css` loads after `picker.css`/`code-block.css` and reflows the
  preview to a single column; the code area wraps rather than widening the pane
  (`.code-content` is `pre-wrap` + `break-all`, so the sheet carries no overflow
  rule of its own by design — horizontal overflow is unreachable regardless of
  width). Guards: `test/main-view-styles.test.ts` (sheet order) and
  `test/main-view-css.test.ts` (layout rules).

### F5 status — the UI is confirmed to render (2026-09-07)

**The main-pane wave's F5 pass was run and reported passing by the repo owner.**
That is the first human confirmation on this branch that any of this
extension's UI renders at all — every earlier gate had been cleared by
instruction.

Take the scope literally: it confirms the wave's click-paths as exercised, not
every state of every panel. The suite still renders no webview, so **a green
suite remains necessary and nowhere near sufficient** for anything visual; that
rule has not softened. What changed is that the baseline is no longer unknown.

Worth remembering *why* it matters here: immediately before this pass, review
found the preview's whole client script was aborting on load (a Temporal Dead
Zone `ReferenceError`), so the pane widen had been dead in a real window while
1205 tests passed and were reported as working. `test/webview-script-executes.test.ts`
exists because of that and is the one test that would have caught it.

### The pane resize — measured, not assumed

`WebviewView` exposes **no** width member and the workbench resize commands are
undocumented internals. Two facts cost real debugging here, both now pinned by
tests:

- **The extension host cannot read the pane's width — but the webview can.**
  It is a real DOM, so `window.innerWidth` inside `PREVIEW_CLIENT_JS` measures
  the pane and posts it back (`measurePane` → `paneMetrics`). The plan's
  premise that "the width cannot be read back" is true only of the *host* API.
  This is what makes the widen closed-loop instead of a blind step count.
- **`increaseViewSize` resizes the part that has the focus, and a focused webview
  does not count** (the workbench sees only its iframe). So `PaneFocus` gives the
  focus to the Variables tree around the steps, then back to the picker or the
  pane; on Escape it goes to the editor or terminal the picker came from.
  `increaseViewWidth` is no way out: it resizes the *editor*, and since VS Code
  1.151 the side bar does not give way. With the Variables section collapsed there
  is no widening: focusing it would open it, and no command closes it again (collapsed
  *during* a preview, the restore does open it).
  `test/pane-resize-host.test.ts` measures the real pane, so a VS Code release
  that changes this turns the suite red.
- The first step is measured, the rest run in one go, and a step that did not
  widen the pane is taken back. Restore undoes the steps that moved it.

Target is `min(screen.availWidth / 3, MAX_PANE_WIDTH_PX)`. `screen.availWidth`
is the **screen**, not the VS Code window — the two differ when the window is
not maximised, and that is an accepted, deliberate approximation (nothing
exposes the window's size). The accepted sash-drag limitation from the plan
still stands: a drag *during* a preview offsets the restore, and no
compensating heuristic may be added.

**A webview message cannot subscribe its own handler.**
`MainViewProvider.onWebviewMessage` is a single-handler **setter**, not a
multicast event: a second subscriber silently replaces the first, and disposing
it clears the slot outright. That killed Cancel, Edit and Insert once. Anything
needing an inbound reply rides the session handler (`pendingMeasure` is the
pattern). Guard: `test/main-view-integration.test.ts` — "Cancel still routes
after showPreview".

### Editing an artifact — one form, two modes

`Edit` in the preview opens the **artifact form**, not the raw `.md`: same
panel, same column as create (`editArtifact.command.ts` exists because the form
needs the `ExtensionContext` the preview does not carry).
`artifactToFormModel` (`FormModelMapper.fromArtifact`) is the inverse of the
engine's read — **anything it drops is deleted from the vault on the next Save**,
which is why `test/edit-artifact.test.ts` asserts it field by field (the byte
round trip itself is the engine's: conformance `serialize/form-*`, `rs-idem-*`).

Edit-mode save goes back to the same file through `artifact.update`: no folder
picker, no filename prompt. It sends the read's `expectedHash` and copies its
`layout` / `frontmatter.paths` (`FormModelMapper.toDraft`); if the file changed since
the read, the engine answers `file.conflict` and the package's `GuardedCreate` shows the
reload / overwrite modal — nothing is written silently.

**Preview edits are staged, never live.** Typing in the code area *and* saving
in the expanded editor (`⤢`) both stage; only **Overwrite** writes, behind a
`confirmModal`. The block editor used to patch and write the `.md` on every
save — two editing surfaces for one block with opposite durability — and no
longer touches disk at all. `BlockWriter` is the single write path.

### Create form — three durable findings (`src/ui/panels/artifactForm/panel.ts`)

- **`openArtifactFormPanel` is a prefill-aware singleton, not a plain reveal.**
  A second call while a form is already open used to `reveal()` and drop the
  incoming `opts` entirely, so a second capture silently reopened the *first*
  capture's form. `decideFormPanelAction({ hasController, hasPrefill, isDirty })`
  now picks one of four actions — `create` / `reveal` / `retarget` /
  `confirm-then-retarget` — and a dirty open form with an incoming prefill goes
  through a `{ modal: true }` confirm (`confirmThenRetarget`) whose Cancel or
  Escape leaves the open form untouched. Every create-from-context path routes
  through this one function, so the fix lives once.
- **`target:` is a form field, not just a frontmatter key.** `ArtifactFormModel`
  carries `target?: string`, rendered in `buildAgentFieldsSection` through the
  shared `buildOptionalTextField` and collected client-side via `TYPE_FIELD_IDS`
  — it belongs in the whole-file table above beside `extension:`, both typed-only
  fields feeding `OutputFileName`.
- **Variables CRUD goes through the engine's `vars.*` ops** (`vars.var.add`,
  `vars.subset.rename`, …) and `artifact.update` for the Variable Set editor —
  each with the `expectedHash` of the read it edits. There is no TS emitter;
  the engine writes canonical ```` ```yaml VKs ```` (Obsidian-style frontmatter,
  `tags` last), so a hand-formatted file is normalised on its first edit.

### Known file-size debt

Measured with `wc -l` at the close of wave 3 of the class refactor (2026-12-26) — **re-measure before
trusting these on a later read**. `preview.ts` was split in W2 (699 → 390); the
653-line parser and 505-line migration service were deleted in W5.

**Over the guideline:** `artifactForm/form.clientJs.ts` (**555** — one `const`
per localised string, deferred split) · `artifactPicker/navigator.ts` (**463**) ·
`varsetForm/varsetForm.render.ts` (449) · `commands/variables.command.ts` (445) ·
`artifactForm/panel.ts` (429) · `ui/panels/settings.panel.ts` (421) ·
`ui/views/variablesView.provider.ts` (411).

**Approaching it:** `artifactPicker/preview.ts` (388) · `app/bridge.ts` (385 — goes
away with its users) · `commands/variables.command.helpers.ts` (379) ·
`kinds/kind-presenter.ts` (376) · `ui/views/mainView.provider.ts` (375 — R10:
anything further must split it first).

A marker for whoever touches one next, not a todo. The seam for a panel file is
the one `artifactForm/` and `preview.ts` were split on: controller · renderers
(`*.render.ts`) · webview script (`*.clientJs.ts`), each as classes (`AGENTS.md`,
Design rules); only the webview script stays a string constant.
