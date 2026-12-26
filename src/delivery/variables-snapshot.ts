import type { ParsedVar } from '../types/parsed-artifact.types.js';

/**
 * The values a preview page sent. Its keys come from vault content and its values from a webview:
 * keys that would reach `Object.prototype` are rejected, not repaired, and what is no text is dropped.
 *
 * Pattern: Value Object
 *
 * @example
 * const values = new VariablesSnapshot(msg.vars).typed();
 */
export class VariablesSnapshot {
    private static readonly UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
    private readonly values: Readonly<Record<string, string>>;

    /**
     * @param raw - The message field, of unknown shape.
     * @example
     * new VariablesSnapshot({ 'VK-host': 'db' });
     */
    constructor(raw: unknown) {
        const safe = Object.create(null) as Record<string, string>;
        const entries: [string, unknown][] = typeof raw === 'object' && raw !== null ? Object.entries(raw) : [];
        for (const [key, value] of entries) {
            if (!VariablesSnapshot.UNSAFE_KEYS.has(key) && typeof value === 'string') { safe[key] = value; }
        }
        this.values = safe;
    }

    /**
     * The values as typed, for a render: the engine owns the defaults.
     *
     * @returns A null-prototype map; empty when nothing was usable.
     * @example
     * new VariablesSnapshot({ 'VK-a': '' }).typed(); // { 'VK-a': '' }
     */
    typed(): Readonly<Record<string, string>> {
        return this.values;
    }

    /**
     * The values for a written file: typed, else the default, else left out so the token stays.
     *
     * @param variables - The variables of the note with their defaults; only these are listed.
     * @returns Name to value.
     * @example
     * snapshot.withDefaults([{ name: 'VK-host', defaultValue: 'localhost' }]); // { 'VK-host': 'localhost' }
     */
    withDefaults(variables: readonly ParsedVar[]): Record<string, string> {
        const out: Record<string, string> = {};
        for (const { name, defaultValue } of variables) {
            const effective = this.values[name] || defaultValue;
            if (effective) { out[name] = effective; }
        }
        return out;
    }
}
