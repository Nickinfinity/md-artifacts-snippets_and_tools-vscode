import type { PreviewVarTarget } from '../types/varset.types.js';

/**
 * Which preview receives applied variable values, and who hears that one
 * opened or closed.
 *
 * Pattern: Observer (subject)
 *
 * @example
 * const targets = new PreviewTarget();
 * const off = targets.onChanged(active => keys.setPreviewActive(active));
 */
export class PreviewTarget {
    private active: PreviewVarTarget | undefined;
    private readonly listeners = new Set<(active: boolean) => void>();

    /**
     * Subscribes to "is a preview open?" changes.
     *
     * @param listener - Receives `true` on register, `false` on release.
     * @returns A function that unsubscribes the listener.
     * @example
     * const off = targets.onChanged(active => console.log(active));
     */
    onChanged(listener: (active: boolean) => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    /**
     * Registers the preview that should receive variable-set actions.
     *
     * @param target - The live preview's callback bag.
     * @returns A releaser. It clears the slot only while this target still
     * holds it, so a late release cannot clear a newer preview.
     * @example
     * const release = targets.set(target);
     * release();
     */
    set(target: PreviewVarTarget): () => void {
        this.active = target;
        this.notify();
        return () => {
            if (this.active !== target) { return; }
            this.active = undefined;
            this.notify();
        };
    }

    /**
     * The currently registered preview target.
     *
     * @returns The live preview's callback bag, or `undefined` when none is open.
     * @example
     * targets.get()?.currentValues();
     */
    get(): PreviewVarTarget | undefined {
        return this.active;
    }

    /**
     * Tells every listener whether a preview is registered.
     *
     * @returns Nothing.
     * @example
     * this.notify();
     */
    private notify(): void {
        for (const listener of this.listeners) { listener(this.active !== undefined); }
    }
}
