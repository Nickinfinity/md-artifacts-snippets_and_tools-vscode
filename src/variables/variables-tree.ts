import * as vscode from 'vscode';
import type { ParsedArtifactFile } from '../types/parsed-artifact.types.js';
import type { VarSetMapper, VarsFileShape } from './var-set-mapper.js';
import type { VariablesStore } from './variables-store.js';

/**
 * The three levels of the Variables tree, in display order.
 *
 * A runtime array with the type **derived from it**, rather than a bare union:
 * these values are also `TreeItem.contextValue`s, which `package.json`'s
 * `view/item/context` `when` clauses match on — and a `when` naming a value no
 * node produces renders **no menu entry**, silently. A type alone cannot be
 * enumerated at runtime, so the guard that pins the manifest to these kinds
 * (`package-variables-menus.test.ts`) needs the array to exist. One
 * declaration, both uses.
 */
export const VARIABLE_NODE_KINDS = ['file', 'subset', 'var'] as const;

/** One of the three tree levels — derived from `VARIABLE_NODE_KINDS`, never re-spelled. */
export type VariableNodeKind = typeof VARIABLE_NODE_KINDS[number];

/**
 * `contextValue` of a file row, one per {@link VarsFileShape} — the menus key
 * each row's single `+` off it (blank: Add…, flat: Add variable, sets: Add
 * sub-set). Index-aligned with no other list; `fileContextValue` maps a shape.
 */
export const FILE_CONTEXT_VALUES = ['fileBlank', 'fileFlat', 'fileSets'] as const;

/**
 * Every `contextValue` a tree row can carry — the three file shapes plus the
 * `subset` and `var` kinds. A bare `file` is never produced.
 * `package-variables-menus.test.ts` pins the manifest's `viewItem` clauses to it.
 */
export const VARIABLE_CONTEXT_VALUES = [...FILE_CONTEXT_VALUES, 'subset', 'var'] as const;

/**
 * Max characters shown for a var's value before it is truncated with `…`.
 * A value at exactly this length is untouched; one character over is cut
 * and marked — see `truncateValue`.
 */
export const VALUE_TRUNCATE_LIMIT = 40;

/**
 * One row of the read-only Variables tree — a file, a sub-set within it, or
 * a `name = value` var within a sub-set.
 *
 * Flat by design (not nested): `parentId` links a node to its parent, so the
 * `VariablesTree.getChildren` filters this list by `parentId` instead
 * of walking a tree shape. Kept `vscode`-free so `buildVariableNodes` stays
 * pure and testable without an extension host.
 *
 * Pattern: Value Object
 *
 * @example
 * { id: '/vault/Variables/a.md', parentId: null, kind: 'file', label: 'Local Dev' }
 */
export interface VariableNode {
	/** Stable id — file path, or `<parentId>::subset:<i>` / `::var:<i>`. */
	id: string;
	/** Parent node's `id`; `null` for a top-level file node. */
	parentId: string | null;
	/** Which tree level this node renders at. */
	kind: VariableNodeKind;
	/** Display label — already sanitized to a single line. */
	label: string;
	/**
	 * `file` nodes only: the file's {@link VarsFileShape}. A `flat` file's vars
	 * hang straight off the file (no sub-set level) and sub-set commands accept
	 * the file node as block 0 — see `resolveTarget`.
	 */
	shape?: VarsFileShape;
	/** Lower-cased text the search filter matches against (name + value for a var). */
	searchText?: string;
	/**
	 * Grey text beside the label (`TreeItem.description`): a file's tags as
	 * `#tag`, a sub-set's description — single-line, length-bounded.
	 */
	detail?: string;
	/** Hover text (`TreeItem.tooltip`): the full description, plus tags for a file. */
	tooltip?: string;
}

/** Marker appended to a value cut by `VALUE_TRUNCATE_LIMIT`. */
const TRUNCATION_MARK = '…';

/**
 * The read-only tree of the `md-artifacts.variablesView`: the vault's variables files, their
 * sub-sets and their variables.
 *
 * Reads the files through the app's one `VariablesStore`, which the Save-as-Variable-Set flow
 * invalidates too: a second store would keep this tree stale after such a save.
 *
 * Pattern: Composite, Adapter
 *
 * @example
 * const tree = new VariablesTree(store, new VarSetMapper(new VariableMapper()));
 * vscode.window.createTreeView(VariablesTree.viewType, { treeDataProvider: tree });
 */
export class VariablesTree implements vscode.TreeDataProvider<VariableNode> {
	/** The view id declared in `package.json`'s `contributes.views`. */
	static readonly viewType = 'md-artifacts.variablesView';

	private readonly changeEmitter = new vscode.EventEmitter<VariableNode | undefined | null | void>();
	/** Fired by a new filter and by every invalidation of the store. */
	readonly onDidChangeTreeData = this.changeEmitter.event;

	private nodes: VariableNode[] = [];
	private filter = '';
	private readonly storeSub: vscode.Disposable;

	/**
	 * Redraws on every invalidation of the store, whoever calls it.
	 *
	 * The listener fires `changeEmitter` directly and must never call `refresh()`: the store
	 * calls it inside `invalidate()`, so that would recurse for ever.
	 *
	 * @param store - Lists the files and tells when they changed.
	 * @param mapper - Gives the shape and the sub-sets of a file.
	 * @example
	 * new VariablesTree(store, new VarSetMapper(new VariableMapper()));
	 */
	constructor(
		private readonly store: Pick<VariablesStore, 'files' | 'onChange' | 'invalidate'>,
		private readonly mapper: VarSetMapper,
	) {
		this.storeSub = store.onChange(() => { this.changeEmitter.fire(); });
	}

	/** Current search text (`''` when none). */
	get filterText(): string { return this.filter; }

	/**
	 * Sets the search text and redraws. Re-uses the cache of the store, so typing
	 * does not re-read the vault.
	 *
	 * @param query - Search text; `''` clears.
	 * @returns Nothing.
	 *
	 * @example
	 * tree.setFilter('host');
	 */
	setFilter(query: string): void {
		this.filter = query;
		this.changeEmitter.fire();
	}

	/**
	 * Invalidates the variables store, which re-renders the tree from disk.
	 *
	 * The re-render is not spelled here: `invalidate()` calls the
	 * `onChange` listeners, `storeSub` is one and fires `changeEmitter`. Adding
	 * an explicit `changeEmitter.fire()` back would double-fire every refresh.
	 *
	 * @returns void
	 *
	 * @example
	 * tree.refresh();
	 */
	refresh(): void {
		this.store.invalidate();
	}

	/**
	 * Releases this tree's subscription to the app's `VariablesStore`.
	 *
	 * One `Disposable`, not an array — there is exactly one subscription. The
	 * store lives as long as the app, so a tree that never disposes leaks a
	 * listener onto it until then.
	 *
	 * @returns void
	 *
	 * @example
	 * context.subscriptions.push(tree);
	 */
	dispose(): void {
		this.storeSub.dispose();
	}

	/**
	 * Returns a node's children: top-level file nodes when called with no
	 * element, otherwise the nodes whose `parentId` matches it.
	 *
	 * The vault scan happens only on the top-level call, and its result is
	 * cached on `this.nodes` for the same render pass's child lookups.
	 *
	 * @param element - Parent node, or `undefined` for the tree root.
	 * @returns Child nodes for `element`, or `[]` when no vault is configured.
	 *
	 * @example
	 * await tree.getChildren(); // → top-level file nodes
	 */
	async getChildren(element?: VariableNode): Promise<VariableNode[]> {
		if (!element) {
			const files = await this.store.files(); // none without a vault
			this.nodes = this.filterVariableNodes(this.buildVariableNodes(files), this.filter);
			return this.nodes.filter(n => n.parentId === null);
		}
		return this.nodes.filter(n => n.parentId === element.id);
	}

	/**
	 * Adapts a `VariableNode` to a `vscode.TreeItem` — the only place this
	 * feature touches the `vscode` tree-rendering API.
	 *
	 * `file` and `subset` nodes are collapsible; `var` nodes are leaves.
	 *
	 * @param node - Node returned from `getChildren`.
	 * @returns The `TreeItem` VS Code renders for `node`.
	 *
	 * @example
	 * tree.getTreeItem({ id: 'a', parentId: null, kind: 'file', label: 'Local Dev' });
	 */
	getTreeItem(node: VariableNode): vscode.TreeItem {
		const filtering = this.filter.trim() !== '';
		let collapsibleState = vscode.TreeItemCollapsibleState.None;
		if (node.kind !== 'var') {
			collapsibleState = filtering
				? vscode.TreeItemCollapsibleState.Expanded
				: vscode.TreeItemCollapsibleState.Collapsed;
		}
		// A sub-set row with no title can only come from a hand-written file
		// (the form and the pane always name one); shown, never written.
		const label = node.kind === 'subset' && node.label === '' ? vscode.l10n.t('(no name)') : node.label;
		const item = new vscode.TreeItem(label, collapsibleState);
		item.description = node.detail;
		item.tooltip = node.tooltip;
		// VS Code remembers expansion per item id and ignores a new state for a
		// known id, so filtered results get their own ids to open expanded.
		item.id = filtering ? `${node.id}#search` : node.id;
		item.contextValue = node.kind === 'file' ? this.fileContextValue(node.shape ?? 'blank') : node.kind;
		item.iconPath = new vscode.ThemeIcon(
			node.kind === 'file' ? 'file' : node.kind === 'subset' ? 'symbol-namespace' : 'symbol-variable',
		);
		// No `item.command` on a file node — deliberately. A single click is
		// RESERVED for a different behaviour (not yet decided), so it must stay
		// unbound rather than being spent on "open the edit form": the edit form
		// is reached by the inline pencil (`OPEN_FILE_COMMAND_ID`) and the
		// context menu. VS Code's TreeItem exposes no double-click hook, so a
		// double-click route would need a click-timing shim in the tree —
		// not worth inventing until the single-click behaviour is specified.
		return item;
	}

	/**
	 * Pure transform — flattens already-parsed variable files into the tree's
	 * row list: one `file` node per artifact, one `subset` node per
	 * `extractSubSets` entry, one `var` node per `name = value` pair.
	 *
	 * Does no I/O: `getChildren` reads the files and passes them in, so this is testable with a plain
	 * fixture array.
	 *
	 * @param files - Parsed `artifactType: Variables` files, e.g. from `VariablesStore.files`.
	 * @returns Flat, parent-linked `VariableNode[]` in file → sub-set → var order.
	 *
	 * @example
	 * tree.buildVariableNodes(parsedFixture).map(n => n.kind) // → ['file', 'subset', 'var', 'var']
	 */
	buildVariableNodes(files: ParsedArtifactFile[]): VariableNode[] {
		const nodes: VariableNode[] = [];

		for (const file of files) {
			const fileId = file.filePath;
			// Empty sub-sets included — a just-created one must appear (and its index
			// must match `resolveTarget`'s, which reads the same list).
			const subSets = this.mapper.extractSubSets(file, { includeEmpty: true });
			const shape = this.mapper.shapeOf(file);
			// Only an untitled one-block file skips the sub-set level — a single
			// *titled* sub-set is still listed, so a title is never hidden.
			const flat = shape === 'flat';
			const fileLabel = this.stripControlChars(file.frontmatter.title || file.fileName);
			const tagLine = (file.frontmatter.tags ?? []).map(t => `#${this.stripControlChars(t)}`).join(' ');
			const fileDesc = this.stripControlChars(file.frontmatter.description ?? '');
			nodes.push({
				id: fileId,
				parentId: null,
				kind: 'file',
				label: fileLabel,
				shape,
				// Tags beside the name (compact); description + tags on hover; all searchable.
				detail: tagLine || undefined,
				tooltip: [fileDesc, tagLine].filter(Boolean).join('\n') || undefined,
				searchText: `${fileLabel} ${fileDesc} ${tagLine}`.toLowerCase(),
			});

			subSets.forEach((subSet, subIdx) => {
				// Ids keep the `::subset:<i>` segment even when the level is not
				// shown — every var command decodes its sub-set from the id.
				const subsetId = `${fileId}::subset:${subIdx}`;
				if (!flat) {
					const heading = this.stripControlChars(subSet.heading);
					// `subSets` is block-aligned for a sub-sets file (empty ones included).
					const desc = this.stripControlChars(file.blocks[subIdx]?.description ?? '');
					nodes.push({
						id: subsetId, parentId: fileId, kind: 'subset', label: heading,
						detail: desc ? this.truncateValue(desc) : undefined,
						tooltip: desc || undefined,
						searchText: `${heading} ${desc}`.toLowerCase(),
					});
				}

				subSet.vars.forEach((v, varIdx) => {
					const name = this.stripControlChars(v.name);
					nodes.push({
						id: `${subsetId}::var:${varIdx}`,
						parentId: flat ? fileId : subsetId,
						kind: 'var',
						label: `${name} = ${this.truncateValue(v.defaultValue)}`,
						searchText: `${name} ${this.stripControlChars(v.defaultValue)}`.toLowerCase(),
					});
				});
			});
		}

		return nodes;
	}

	/**
	 * Narrows a node list to a case-insensitive search, keeping tree shape.
	 *
	 * A node survives when it matches, when an ancestor matches (a matching set
	 * or sub-set shows everything inside it), or when a descendant matches (the
	 * path down to a matching var stays visible). An empty query keeps all.
	 *
	 * @param nodes - Output of {@link buildVariableNodes}, parents before children.
	 * @param query - Raw search text; trimmed and lower-cased here.
	 * @returns The surviving nodes, original order.
	 *
	 * @example
	 * tree.filterVariableNodes(nodes, 'host') // the VK-host rows plus their sub-set and file
	 */
	filterVariableNodes(nodes: VariableNode[], query: string): VariableNode[] {
		const q = query.trim().toLowerCase();
		if (q === '') { return nodes; }
		const byId = new Map(nodes.map(n => [n.id, n]));
		const keep = new Set<string>();
		const matchedOrUnder = new Set<string>();
		// ── Down: a match keeps its whole subtree (parents precede children) ──
		for (const n of nodes) {
			const parentHit = n.parentId !== null && matchedOrUnder.has(n.parentId);
			if (parentHit || (n.searchText ?? n.label.toLowerCase()).includes(q)) {
				matchedOrUnder.add(n.id);
				keep.add(n.id);
			}
		}
		// ── Up: every kept node keeps its ancestors ──
		for (const id of [...keep]) {
			let parentId = byId.get(id)?.parentId ?? null;
			while (parentId !== null && !keep.has(parentId)) {
				keep.add(parentId);
				parentId = byId.get(parentId)?.parentId ?? null;
			}
		}
		return nodes.filter(n => keep.has(n.id));
	}

	/**
	 * Maps a file shape to its row's `contextValue`.
	 *
	 * @param shape - The file's {@link VarsFileShape}.
	 * @returns `'fileBlank'`, `'fileFlat'` or `'fileSets'`.
	 *
	 * @example
	 * this.fileContextValue('flat'); // → 'fileFlat'
	 */
	private fileContextValue(shape: VarsFileShape): typeof FILE_CONTEXT_VALUES[number] {
		if (shape === 'blank') { return 'fileBlank'; }
		return shape === 'flat' ? 'fileFlat' : 'fileSets';
	}

	/**
	 * Sanitizes and truncates a var's value for the tree label.
	 *
	 * A value at exactly `VALUE_TRUNCATE_LIMIT` characters (after sanitizing) is
	 * returned untouched; anything longer is cut to the limit and suffixed with
	 * `TRUNCATION_MARK`.
	 *
	 * @param value - Raw `defaultValue` from a `ParsedVar`.
	 * @returns Single-line, length-bounded display string.
	 *
	 * @example
	 * this.truncateValue('a'.repeat(41)) // → 'a'.repeat(40) + '…'
	 */
	private truncateValue(value: string): string {
		const clean = this.stripControlChars(value);
		if (clean.length <= VALUE_TRUNCATE_LIMIT) {
			return clean;
		}
		return `${clean.slice(0, VALUE_TRUNCATE_LIMIT)}${TRUNCATION_MARK}`;
	}

	/**
	 * Replaces any character below U+0020 (tab, CR, LF, and the rest of the C0
	 * control range) with a single space.
	 *
	 * Var names and values are authored in vault `.md` files — untrusted input.
	 * A `TreeItem` label renders as plain text (no HTML-escaping burden, unlike
	 * the webview panels), but an embedded newline could still smuggle a fake
	 * extra "row" into the single-line label, so control characters are
	 * collapsed before display.
	 *
	 * @param value - Raw string from parsed frontmatter/vars.
	 * @returns `value` with every control character replaced by `' '`.
	 *
	 * @example
	 * this.stripControlChars('a\nb') // → 'a b'
	 */
	private stripControlChars(value: string): string {
		let out = '';
		for (const ch of value) {
			out += ch.charCodeAt(0) < 0x20 ? ' ' : ch;
		}
		return out;
	}
}
