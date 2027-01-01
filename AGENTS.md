# AGENTS.md

Guidance for AI agents working in this repo. **Read this file first; open an
`agents/*.md` file only when the index below says your task needs it.**

## Branching and pull requests

**Work happens on `feature/<slug>`. Pull requests always target `develop` — never
`main`.** `main` is the protected release branch (PR required, one code-owner
approval, no force-pushes) and only receives `develop` promotions. A feature PR
opened against `main` cannot be undone cleanly: reverting leaves the commits as
ancestors of `main` (a later promotion silently skips them), and rewinding needs
an admin to lift and restore protection (capture the full protection payload
first — the API takes a whole-object `PUT`). This happened once (PR #7, rewound
2026-08-18). Check the base before opening the PR.

```
feature/<slug>  ──PR──▶  develop  ──PR──▶  main
```

Per-wave commits, ticket ids leading the subject, `git rm -r docs` before the PR
— see [`agents/plans.md`](agents/plans.md).

## Commands

```bash
pnpm install           # Install deps (no node_modules by default — run after clone)
npm run compile        # One-off TypeScript build (outputs to dist/)
npm run watch          # Watch mode for development
npm run lint           # ESLint check (src/)
npm run test           # Compile + lint + run all tests (1335 passing at the close of VSX-293)
rm -rf dist && npm test # REQUIRED after any file delete or rename — see below
npx tsc --noEmit       # Type-check only — IDE diagnostics can be stale
```

- **Clean-rebuild rule.** `tsc` does not remove orphaned output, so a deleted
  test's stale compiled file keeps running and *inflates* the pass count (or fails
  against code that is gone). `rm -rf dist` after any delete or rename.
- **Engine smoke tests** run only with `MDA_BIN` set (pinned binary,
  `/Users/nick/.local/mda-v0.14.0/bin/mda`); without it they skip loudly
  (`ENGINE SMOKE SKIPPED`). Tests use temp vaults with `MDA_CONFIG_DIR` in a temp dir.
- **macOS socket-path caveat.** `.vscode-test.mjs` pins
  `--user-data-dir=/tmp/mda-vsct` (macOS caps unix socket paths at 103 chars).
  `listen EINVAL … .sock` does not mean the suite is broken — never fall back to a
  partial gate.
- **F5** launches the Extension Development Host.

## What this extension does

**MD Artifacts: AI Snippets & Tools** brings an Obsidian vault's snippets,
templates, commands, agent configs, AI prompts and variables into VS Code: an
activity-bar home (a main pane that lists create-form types and hosts the insert
preview; a Variables pane), a QuickPick artifact picker, a create/edit form, and
Variable Sets. **It requires the `mda` engine** (a separate Rust binary, `mda
serve`, JSON-RPC over stdio, protocol 2.4): every vault and workspace file read
and write, every parse, render and vault rule is the engine's (R-4: no TS
fallback). The extension owns only what is VS Code-specific — menus, panes,
webviews, delivery to editor / terminal / clipboard, confirmations, localisation.

## The engine client — rules every task touches

- **The client is the shared package `md-artifacts-client-lib-ts`** (tag `v0.1.0`):
  process, wire, handshake, restart, error texts, vault path rule, HTML escaping,
  language tables and webview transport. A bug in it is fixed there and released,
  never worked around here. `src/app/snippets-app.ts` is the Composition Root: the
  only place that builds the client. `extension.ts` only starts and disposes the app.
- **`src/app/bridge.ts` and `src/app/bridge.services.ts` are scaffolding**: the old
  function names over the app's objects (`getEngine`, `readNote`, `updateNote`, …) and over
  the objects that need no connection (`getEntry`, `labelForVar`, …), for code that is not a
  class yet. New code takes the objects by constructor and never imports a bridge.
- `NoteMapper` turns the package's `Note` into the file the screens use; `FormModelMapper`
  turns the form's values into the package's `NoteDraft` and back; `VaultPlaces` checks every
  path the engine sends. Nothing in `src/` starts a process. Guard: `test/architecture.test.ts`.
- **Engine output is untrusted** — shape-guarded; its strings reach webviews only
  through `Html.escape` / `Html.scriptString`.
- **Errors are codes + string params**, localised through the one table
  (the package's `MessageCatalog`) — never shown raw; `op.bad_request.reason` is log-only.
- **Every write of a read file sends that read's `expectedHash` and copies its
  `layout` and `frontmatter.paths` into the model**, or the engine refuses a
  flagged / index file. `updateNote` of the bridge does both. Conflicts (`file.conflict`,
  `file.exists`) are the package's `GuardedCreate`, reached through `createNote`,
  `updateNote` and `sendWrite`.
- **The engine sends no change events** — caches are invalidated by the
  package's `VaultWatcher` (`onVaultChanged` of the bridge).
- **A TS re-implementation of anything the engine answers is a defect** (a sibling
  of the engine). The only recorded file-system exceptions outside the engine
  (E-1) are `shared/scratch-files.ts` (extension storage),
  `delivery/folder-browser.ts` (folder navigation; `bridge.services.ts` hands both `workspace.fs`) and
  `create-from-surface.command.ts` (capture size check) — held exactly by
  `test/w5-cleanup-guard.test.ts`.
- The on-disk format is the engine's: ```` ```yaml VKs ```` defaults only — see
  [`ARTIFACT_FILE_FORMAT.md`](ARTIFACT_FILE_FORMAT.md).

## Read this when…

| Your task touches | Read |
|---|---|
| Folder layout, activation, the picker, the main pane / webview transport, the pane resize, the edit/create form | [`agents/architecture.md`](agents/architecture.md) |
| Insert commands, editor vs terminal target, 🔒 terminal send | [`agents/insert-and-terminal.md`](agents/insert-and-terminal.md) |
| Templates / AI Agents Config, Create File, 🔒 template indexes, flagged payloads | [`agents/whole-file-and-indexes.md`](agents/whole-file-and-indexes.md) |
| Variable Sets, the Variables pane or editor | [`agents/variables.md`](agents/variables.md) |
| Preview message protocol, shared UI pieces (tags field, reorder, View Info) | [`agents/webview-ui.md`](agents/webview-ui.md) |
| Any user-visible string, nls / l10n bundles, 🔒 escaping detail | [`agents/i18n.md`](agents/i18n.md) |
| Dependencies, `package.json`, `.vscodeignore`, packaging | [`agents/packaging.md`](agents/packaging.md) |
| Writing or running a plan | [`agents/plans.md`](agents/plans.md) |

## Single sources of truth

Each fact lives in **one** place, held by a named guard. Re-implementing one is
the regression this table exists to prevent.

| Fact | Sole owner | Guard |
|---|---|---|
| Every vault rule — parse, serialize, flags, slugs for vault files, index links, frontmatter keys, migration, render, var-set apply / save, Variables mutation, vault-path containment | **the engine** (`mda` `v0.14.0`) | engine conformance + op cases; `w5-cleanup-guard.test.ts` (deleted services stay deleted) |
| Artifact types | `kinds/kind-presenter.ts` — `KindPresenter`: `getEntry` / `getAllTypes` (+ O-2 handshake vs the engine) | `constants.test.ts` · the package's `handshake-check.test.ts` |
| Settings section | `settings/settings-store.ts` — `SettingsStore`: the pane settings, their write gate, the engine settings read at start (the vault is the package's `SessionVault`) | `config-session-vault.test.ts` (never call `getConfiguration('mdArtifacts')` elsewhere) |
| Context keys | `kinds/context-keys.ts` — `ContextKeys` | `context-engine.test.ts` |
| Engine process, wire, errors | package `/core`, `/vscode` | `architecture.test.ts` |
| Note → parsed file · form ↔ draft · Variables row → parsed file | `notes/note-mapper.ts` · `notes/form-model-mapper.ts` · `variables/var-set-mapper.ts` | `engine-adapt.test.ts` · `form-model-mapper.test.ts` · `varset-shape-engine.test.ts` |
| A structured default value is shown as empty text | `shared/variable-mapper.ts` — `VariableMapper`, injected into the three mappers | the same three |
| Variables listing (cache over `vars.list`) | `variables/variables-store.ts` — `VariablesStore`, one per app | `varset-scanner-singleton.test.ts` |
| Which object gets which | `src/app/snippets-app.ts` | `app-start.test.ts` · `bridge.test.ts` |
| Design rules on `src/` (patterns, layers, module state, doors, unused exports) | the package's rules, run here with a list of known violations that can only shrink (`architecture.allowlist.ts`) | `architecture.test.ts` |
| HTML escaping | package `Html.escape` (all five of `&<>"'`) | `webview-snippets.test.ts` |
| Webview `esc` / `lbl` | `shared/webviewSnippets.ts` — `WEBVIEW_ESC_LBL_JS` | `webview-snippets.test.ts` |
| Script-context escaping (`<\/`, `<!--`) | package `Html.scriptString` | `webview-snippets.test.ts` |
| Bundle values never reach HTML unescaped | `escape` / `scriptString` / `scriptString(escape(…))` | `l10n-html-escaping.test.ts` |
| `<VK-xxx>` token syntax (UI highlighting, live detection) | `shared/code-highlighter.ts` — `VK_TOKEN_RE` (matches `</VK-xxx>` too), `extractVars` | `vk-closing-tag.test.ts` (one declaration + the webview `vkWrap` twin) |
| Language tables | package `LANGUAGE_TABLES`, read through `LanguageCatalog` | `language-consistency.test.ts` |
| Context-menu surfaces | `constants.ts` — each `ARTIFACTS` entry's `contexts` | `package-menus.test.ts` · `package-create-menus.test.ts` |
| Write-a-file vs insert · single-block forms | `constants.ts` — `writesFile`, `form.multiBlock` (read via `writesWholeFile` / `canMultiBlock`) | `artifact-type-config.test.ts` |
| Create File default name | `delivery/output-file-name.ts` — `OutputFileName` (the write is the engine's) | `template.service.test.ts` |
| What happens to rendered text | `delivery/` — `DeliveryFlow` renders, one `DeliveryAction` delivers (`InsertAtCursor`, `CopyToClipboard`, `SendToTerminal`); `CreateFile` writes a workspace file. `preview/preview-delivery.ts` picks which | `delivery-flow.test.ts` · `create-file-engine.test.ts` · `preview-insert-engine.test.ts` |
| A template index run | `delivery/index-run-flow.ts` — `IndexRunFlow` | `multi-index-runner.test.ts` |
| 🔒 Every terminal send (escape refusal, question, paste wrap) | `delivery/send-to-terminal.ts` — `SendToTerminal` | `terminal-sink-guard.test.ts` · `send-to-terminal.test.ts` |
| Path containment rule | package `VaultPath.isWithin` | `path-containment.test.ts` |
| Create-form payload shape | `artifactForm/form.clientJs.ts` — client `extractModel()` | `form-clientjs-model-shape.test.ts` |
| Create-surface derivation | `kinds/kind-presenter.ts` — `getCreateFormTypes()` | `package-create-menus.test.ts` |
| Webview transport (queue-while-hidden, dispose ≠ cancel) | package `WebviewChannel` | `main-view-integration.test.ts` |
| The main pane: idle page or preview, and its reveal | `views/main-pane.ts` — `MainPane`, one per app, reached as `PreviewPane` | `main-view-integration.test.ts` · `main-view-preview.test.ts` |
| Which note and block are on screen | `preview/shown-note.ts` — `ShownNote`, one per preview | `shown-note.test.ts` · `preview-controller.test.ts` |
| 🔒 One webview command → one handler, with its guard | `shared/webview-action.ts` — `WebviewAction`, in a package `MessageRouter` | `webview-action.test.ts` |
| Command id of a create or browse row | `KindPresenter.createCommand` / `browseCommand` | `constants.test.ts` |
| Temp edit files | `shared/scratch-files.ts` — `ScratchFiles` (names, folders, sweep) · `shared/scratch-editor.ts` — `ScratchEditor` (first user: `BlockEditSession`) | `scratch-file.service.test.ts` · `scratch-editor.test.ts` |
| Capture shape | `types/artifact-form.types.ts` — `CaptureResult` | compiler |
| Pane width / Variables height | `shared/pane-width-controller.ts` · `shared/pane-focus.ts` · `shared/pane-layout.ts` | `pane-width.service.test.ts` · `pane-focus.test.ts` · `pane-resize-host.test.ts` (real workbench) · `pane-layout.service.test.ts` |
| Modal confirmation | package `VsConfirmPrompt` (`confirmModal` of the bridge) | `edit-artifact.test.ts` · `preview-buttons.test.ts` |
| Block-code writes | `preview/block-writer.ts` — `BlockWriter` (→ `artifact.patch`); `preview/staged-edit.ts` asks first | `preview-buttons.test.ts` · `preview-persist-engine.test.ts` · `staged-edit.test.ts` |
| Max pane width / code-area min height | `constants.ts` — `MAX_PANE_WIDTH_PX`, `CODE_BLOCK_MIN_LINES` | `preview-buttons.test.ts` |
| Insert target (editor vs terminal) | `KindPresenter.insertTarget` | `insert-target.test.ts` |
| Which open preview takes a Variable Set | `preview/preview-target.ts` — `PreviewTarget` | `preview-target.service.test.ts` |
| Variables file shape | `variables/var-set-mapper.ts` — `VarSetMapper.shapeOf` (adapter, equal to `vars.list`'s `shape`) | `varset-shape-engine.test.ts` · `variables-file-shapes.test.ts` |
| Variables-pane row actions | `constants.ts` — `VARIABLES_ROW_ACTIONS` + friends | `package-variables-menus.test.ts` |
| Reorder control · tags field · View Info | `shared/reorder-buttons-view.ts` · `shared/tags-field-view.ts` · `ui/panels/infoPanel/` | `reorder-controls.test.ts` · `variables-info.test.ts` |
| `VK-` name prefix | form `renderVarNameCell` / client `vkName`; pane `withVkPrefix` (twins) | `varset-form-subset-controls.test.ts` · `variables-command.test.ts` |
| i18n packaging · key naming | `.vscodeignore` + `"l10n": "./l10n"`; the English string **is** the key | `packaging-assets.test.ts` · `l10n-bundle.test.ts` |
| No unused export · the removed migration and old settings stay gone | `test/unused-exports.ts` (its allowlist is in the test) | `unused-exports.test.ts` · `old-ways-guard.test.ts` |
| Only ```` ```yaml VKs ```` anywhere in `src` / `test` | — (L-5) | `w5-cleanup-guard.test.ts` |

**Context menus derive from `constants.ts`, always.** `package.json`'s
`contributes.commands` / `menus` are a static mirror (read before activation);
a type wired in constants but missing there shows **no menu entry, no error** —
the `package-*menus` guards catch it. **Never write `ARTIFACTS.find(...)`, a
second HTML escape, or a second slug.**

## 🔒 Escaping is per destination

| Destination | Rule |
|---|---|
| HTML text or attribute | `html.escape` |
| A string literal inside a client script | `html.scriptString` |
| A localised string a client script concatenates into HTML | `html.scriptString(html.escape(l10n.t(...)))` |

`html` is the package's `Html`. `escape` is wrong inside `<script>`; `scriptString` is not an HTML escape. Escape
**after** formatting (`html.escape(l10n.t('x {0}', v))`), never both, never neither.
Keep markup out of bundle strings. Detail: [`agents/i18n.md`](agents/i18n.md).

## Design rules — DRY, OOP, SOLID, design patterns

**All code follows these: `src/` and the test helpers.** Code that does not yet is
moved by a plan (now `docs/plans/engine-3-oop/`, local only), not by a drive-by edit.
New code never adds a loose function, even next to old ones.

- **DRY comes first.** One owner per behaviour. Search `src/` (and the shared
  packages) for an existing owner before adding a class; extend it if there is one.
- **Behaviour lives in classes** behind small role interfaces, each playing a named
  design pattern. Every class and interface doc says `Pattern: <name> (<role>)`;
  plain data says `Value Object` or `DTO`.
- **No loose function.** Every exported behaviour is a method; a private helper is a
  private method. Exempt: `activate` / `deactivate`, constant tables, webview script
  texts, `suite` / `test` blocks.
- **Reuse through abstraction.** A second use extends, composes or parameterises the
  existing class: Template Method for a shared frame, Strategy for a varying step,
  Decorator for an addition. Never a copy.
- **Decoupled from VS Code.** A feature class takes an interface for prompts, notices,
  clipboard, terminals and commands; only its Adapter calls `vscode.window` and the like.
- **No unused code.** Delete an export without a user, and whatever a shared package
  (`md-artifacts-client-lib-ts`) already owns, in the same change.
- **A refactor changes no pixel and no event**: HTML, ids, CSS, texts, webview messages,
  commands, menus and keys stay as they are.
- **A pattern has to be true.** A name that does not describe the class is a defect.
- **Constructor injection from one Composition Root.** No Service Locator, no
  module-level mutable state.
- **Constant tables stay constants** (`types/constants.ts`) and are passed in.
- **The plan's class map is the design** ([`CREATING_A_PLAN.md`](CREATING_A_PLAN.md)
  §4.1). An interface with one implementation is correct when the map names it as a seam.
- **KISS and `ponytail` apply only inside a class's body**, never to the design.

## Code Style

### ⚠️ File complexity limits (READ FIRST)

**Never grow a file into a god-object.** One extra import line is cheap; a
1000-line file is paid for on every read.
- A `.ts` file stays under **~400 lines**. Plan a split at ~500. **Past 700, split before adding.**
- A function stays under **~50 lines** (ESLint caps cognitive complexity at 15, `S3776`).
- A class owns **one concern** — if you need a `// ── Section X ──` banner to
  navigate inside it, that section wants its own file.

**Splitting pattern:** a domain feature gets a folder, not a file — one class per
`*.ts`, named after its responsibility. What several classes need is a class of its
own, injected into them; never a module-level singleton in a `shared.ts`.

**Worked examples** (they predate the design rules: keep the seams, build them as
classes). The picker was one 1182-line `artifactPicker.panel.ts`; it
was split by concern into the folder above, controllers composing via callback
bags. Later `preview.ts` hit 595 lines and was cut on the seam `artifactForm/`
already used — **controller** (`preview.ts`) · **renderers**
(`preview.render.ts`) · **webview script constant** (`preview.clientJs.ts`) ·
**pure helpers** (`preview.helpers.ts`) — landing at 300 with no behaviour
change. Use that seam for a panel file before inventing another.

**Reaching for a file that is already large?** Different concern → a new class in a
sibling file. Service/cross-cutting → a class in the feature folder that owns the concern (`src/preview/`, `src/delivery/`, …), never the panel. Only if both are "no" with a reason does
it go in the existing file. Notice a file crossed 400 lines while finishing a
feature → propose the split in that PR, not later.

Current over-the-line files: [`agents/architecture.md`](agents/architecture.md#known-file-size-debt) (re-measure before trusting).

### Invariants (each cost a real bug here)

**An invariant stated in a comment is not an invariant.** Two comments here
asserted contracts that had *already* broken: `artifact-type-config.service.ts` (now `KindPresenter`)
claimed nothing else traversed `ARTIFACTS` (six sites did), and `constants.ts`
said "keep the two directions consistent" about language tables that had drifted
— with the effect that **no Objective-C fence worked at all**. → Every
cross-file invariant gets a **test**, and the comment names it.

**Any list enumerating a domain set is derived, or drift-guarded.**
`VALID_TYPES` was a hand-copy of the `ARTIFACTS` types; a missing entry silently
downgraded to `'snippet'` — wrong behaviour, no error.

**A guard test that cannot fail is decoration.** Prove each new guard by
reintroducing the exact bug, watching it go red, then restoring. This caught a
guard here that passed against the very drift it was written for.

**"Duplicate" is a claim about behaviour, not shape.** Diff the bodies before
collapsing: the webview `esc` "copies" escaped 5, 4, 3 and **0** characters, and
the one that escaped nothing was writing unescaped user values into HTML
attributes.

**Webview client JS cannot import — so it gets one shared exported snippet
string, never a copy-paste** (`WEBVIEW_ESC_LBL_JS`, carried by
`CODE_BLOCK_CLIENT_JS` so consumers inherit it exactly once).

**Data crossing a webview message is untrusted.** Keep its guard (`panel.ts`'s
`getEntry` try/catch, the var-set payload shape guards) and escape everything
interpolated into webview HTML. **So is engine output** (see the engine-client rules).

### Comments
- Every function and interface must have a JSDoc block that includes: a concise description, `@param` tags, a `@returns` tag, and at least one `@example`.
- Every class and interface doc also has a `Pattern: <name> (<role>)` line.
- Add inline section comments (e.g. `// ── Section name ───`) to visually group logical blocks within longer functions.
- Comments should explain **why**, not **what** — well-named identifiers already describe what the code does.

### File organisation
Vault domain logic is the **engine's**; the client is the shared package (see above).
UI-side logic in classes in the feature folders (`preview/`, `delivery/`, `variables/`, …); a shared helper is a
class that is injected. Constants in
`types/constants.ts`, types in `types/` (**no `vscode` imports there** — adapt at
the edges), webview HTML + message handling in `ui/panels/`. Commands and panels
stay thin wiring.

### ESLint gotchas
- Use `RegExp.exec(str)` not `str.match(re)` — rule `S6594`.
- Use `str.startsWith(x)` not `/^x/.test(str)` — rule `S6557`.
- No nested template literals — extract inner expression to a variable first — rule `S4624`.
- Cognitive complexity limit is 15 per function (`S3776`) — extract sub-methods when approaching it.
