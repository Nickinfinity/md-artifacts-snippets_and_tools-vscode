import type { RuleViolation, SourceRule } from 'md-artifacts-client-lib-ts/testing';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';

/**
 * Finds an exported name that no code under the root uses, its own file included. References are
 * resolved by the TypeScript compiler. An import or a re-export alone is no use; a use through a
 * re-export counts for the re-export and for what it points at. Comments are no use.
 *
 * Pattern: Specification (concrete)
 *
 * @example
 * new UnusedExports(path.resolve('src')).check({ path: 'services/pane-width.service.ts' });
 */
export class UnusedExports implements SourceRule {
	readonly name = 'unused-export';
	private readonly root: string;
	private readonly program: ts.Program;
	private readonly checker: ts.TypeChecker;
	private readonly used = new Set<ts.Symbol>();

	/**
	 * Compiles every `.ts` file under a folder and records what is referred to.
	 *
	 * @param root - The folder to scan.
	 * @throws Error when the folder holds no TypeScript file: a wrong root must not look green.
	 * @example
	 * new UnusedExports(path.resolve('src'));
	 */
	constructor(root: string) {
		this.root = path.resolve(root);
		const files = fs.readdirSync(this.root, { recursive: true, encoding: 'utf8' })
			.filter(file => file.endsWith('.ts'))
			.map(file => file.split(path.sep).join('/'))
			.sort();
		if (files.length === 0) {
			throw new Error(`no TypeScript file under ${root}`);
		}
		this.program = ts.createProgram(files.map(file => path.join(this.root, file)), {
			module: ts.ModuleKind.Node16, target: ts.ScriptTarget.ES2022, strict: true, types: [],
		});
		this.checker = this.program.getTypeChecker();
		for (const file of files) {
			this.collect(this.source(file));
		}
	}

	/**
	 * Lists the unused exports of one file.
	 *
	 * @param unit - The file to check, its path relative to the root.
	 * @returns One entry per unused exported name.
	 * @example
	 * rule.check({ path: 'types/constants.ts' });
	 */
	check(unit: { readonly path: string }): readonly RuleViolation[] {
		const source = this.source(unit.path);
		const module = this.checker.getSymbolAtLocation(source);
		const exports = module ? this.checker.getExportsOfModule(module) : [];
		return exports.filter(symbol => !this.isUsed(symbol)).flatMap(symbol => {
			const at = symbol.declarations?.find(d => d.getSourceFile() === source);
			return at ? [{
				rule: this.name,
				path: unit.path,
				line: source.getLineAndCharacterOfPosition(at.getStart()).line + 1,
				subject: symbol.name,
			}] : [];
		}).sort((a, b) => a.line - b.line);
	}

	/**
	 * The syntax tree of a scanned file.
	 *
	 * @param file - Path relative to the root.
	 * @returns The tree.
	 * @throws Error when the file is not part of the scan.
	 * @example
	 * this.source('extension.ts');
	 */
	private source(file: string): ts.SourceFile {
		const source = this.program.getSourceFile(path.join(this.root, file));
		if (!source) {
			throw new Error(`not scanned: ${file}`);
		}
		return source;
	}

	/**
	 * Records the symbol behind every identifier that is not a declaration's own name. Import and
	 * export declarations are skipped whole.
	 *
	 * @param node - Where to start.
	 * @example
	 * this.collect(source);
	 */
	private collect(node: ts.Node): void {
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
			return;
		}
		if (ts.isShorthandPropertyAssignment(node)) {
			this.mark(this.checker.getShorthandAssignmentValueSymbol(node), node);
		} else if (ts.isIdentifier(node) && !this.isOwnName(node)) {
			this.mark(this.checker.getSymbolAtLocation(node), node);
		}
		ts.forEachChild(node, child => this.collect(child));
	}

	/**
	 * Says whether an identifier names the declaration it sits in.
	 *
	 * @param node - The identifier.
	 * @returns `false` for `a.name`, which refers to something.
	 * @example
	 * this.isOwnName(identifier);
	 */
	private isOwnName(node: ts.Identifier): boolean {
		const parent = node.parent;
		return !ts.isPropertyAccessExpression(parent) && (parent as ts.NamedDeclaration).name === node;
	}

	/**
	 * Marks a symbol, and every alias step from it to the declaration. What a declaration says
	 * about itself is no use: a recursive function needs a caller from outside.
	 *
	 * @param symbol - What an identifier resolved to.
	 * @param from - The identifier.
	 * @example
	 * this.mark(this.checker.getSymbolAtLocation(node), node);
	 */
	private mark(symbol: ts.Symbol | undefined, from: ts.Node): void {
		if (symbol?.declarations?.some(own => ts.findAncestor(from, node => node === own))) {
			return;
		}
		for (let at = symbol; at; at = at.flags & ts.SymbolFlags.Alias ? this.checker.getImmediateAliasedSymbol(at) : undefined) {
			this.used.add(at);
		}
	}

	/**
	 * Says whether an export is referred to. A local `export { x };` is also used when `x` is.
	 *
	 * @param symbol - A symbol of a module's exports.
	 * @returns `true` when it has a user.
	 * @example
	 * this.isUsed(symbol);
	 */
	private isUsed(symbol: ts.Symbol): boolean {
		const local = symbol.declarations?.find(ts.isExportSpecifier);
		const target = local && !local.parent.parent.moduleSpecifier
			? this.checker.getExportSpecifierLocalTargetSymbol(local)
			: undefined;
		return this.used.has(symbol) || (target !== undefined && this.used.has(target));
	}
}
