/**
 * Which variable set filled which variable of the preview. One instance per
 * preview; {@link VariableSources.clear} empties it for the next one.
 *
 * Pattern: Registry
 *
 * @example
 * const sources = new VariableSources();
 */
export class VariableSources {
    private readonly sources = new Map<string, string>();

    /**
     * Records the set that gave `name` its value.
     *
     * @param name - Full variable name.
     * @param setName - Heading of the sub-set the value came from.
     * @returns Nothing.
     * @example
     * sources.set('VK-host', 'Local Development');
     */
    set(name: string, setName: string): void {
        this.sources.set(name, setName);
    }

    /**
     * Forgets the source of one variable, after the user typed over its value.
     *
     * @param name - Full variable name; unknown names are ignored.
     * @returns Nothing.
     * @example
     * sources.remove('VK-host');
     */
    remove(name: string): void {
        this.sources.delete(name);
    }

    /**
     * Forgets every source.
     *
     * @returns Nothing.
     * @example
     * sources.clear();
     */
    clear(): void {
        this.sources.clear();
    }

    /**
     * Names are untrusted, so the object has no prototype: `constructor` is not
     * found unless set, and `__proto__` is an entry like any other.
     *
     * @returns A snapshot of variable name → set name.
     * @example
     * sources.all(); // { 'VK-host': 'Local Development' }
     */
    all(): Record<string, string> {
        const out = Object.create(null) as Record<string, string>;
        for (const [name, setName] of this.sources) { out[name] = setName; }
        return out;
    }
}
