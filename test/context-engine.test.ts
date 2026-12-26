import * as assert from 'node:assert';
import type { TypesGateway, TypeStatus } from 'md-artifacts-client-lib-ts/core';
import { ContextKeys } from '../src/kinds/context-keys.js';
import { KindPresenter } from '../src/kinds/kind-presenter.js';
import type { CommandRunner } from '../src/ports/command-runner.js';
import { ARTIFACTS } from '../src/types/constants.js';

/**
 * Keeps the context keys set through the command runner.
 *
 * Pattern: Test Double (spy)
 *
 * @example
 * const recorded = new RecordedKeys();
 */
class RecordedKeys implements CommandRunner {
	readonly keys = new Map<string, unknown>();

	/** @inheritdoc */
	run(id: string, ...args: readonly unknown[]): Promise<unknown> {
		assert.strictEqual(id, 'setContext');
		this.keys.set(args[0] as string, args[1]);
		return Promise.resolve(undefined);
	}
}

/**
 * Answers `list` with fixed rows, or refuses it when built with none.
 *
 * Pattern: Test Double (stub)
 *
 * @example
 * new FixedTypes([]);
 */
class FixedTypes implements TypesGateway {
	/**
	 * @param rows - The rows, or `null` for a refusal.
	 * @example
	 * new FixedTypes(null);
	 */
	constructor(private readonly rows: readonly TypeStatus[] | null) {}

	/** @inheritdoc */
	list(): Promise<readonly TypeStatus[]> {
		return this.rows ? Promise.resolve(this.rows) : Promise.reject(new Error('vault.not_selected'));
	}

	/** @inheritdoc */
	setEnabled(): Promise<void> {
		return Promise.reject(new Error('not used'));
	}
}

suite('ContextKeys', () => {
	const kinds = new KindPresenter(ARTIFACTS);

	test('active = enabled && dirExists; vaultConfigured = rows present', async () => {
		const recorded = new RecordedKeys();
		await new ContextKeys(new FixedTypes([
			{ type: 'Snippet', enabled: true, dirExists: true },
			{ type: 'Command', enabled: true, dirExists: false },
			{ type: 'Template', enabled: false, dirExists: true },
			{ type: 'Zzz', enabled: true, dirExists: true },
		]), recorded, kinds).refresh();
		assert.deepStrictEqual([...recorded.keys], [
			['md-artifacts.vaultConfigured', true],
			['md-artifacts.snippetsActive', true],
			['md-artifacts.aiagentsconfActive', false],
			['md-artifacts.commandsActive', false],
			['md-artifacts.templatesActive', false],
			['md-artifacts.variablesActive', false],
			['md-artifacts.aipromptsActive', false],
		]);
	});

	test('a refused list sets every key false and resolves', async () => {
		const recorded = new RecordedKeys();
		await new ContextKeys(new FixedTypes(null), recorded, kinds).refresh();
		assert.strictEqual(recorded.keys.size, ARTIFACTS.length + 1);
		assert.deepStrictEqual([...recorded.keys.values()].filter(v => v !== false), []);
	});

	test('the view states set their own keys', async () => {
		const recorded = new RecordedKeys();
		const keys = new ContextKeys(new FixedTypes(null), recorded, kinds);
		await keys.setPreviewActive(true);
		await keys.setVariablesFiltered(false);
		assert.deepStrictEqual([...recorded.keys], [
			['md-artifacts.previewActive', true],
			['md-artifacts.variablesFiltered', false],
		]);
	});
});
