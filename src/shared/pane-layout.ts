/**
 * Sizing rules for both pane settings: the width step count and the height of
 * the variables section.
 *
 * `vscode`-free: the section height is a *fraction* of the pane, never a pixel
 * count, because `WebviewView` exposes no width/size member to derive one from.
 */

/** Default variables-section height as a fraction of the pane (one sixth). */
export const DEFAULT_VARS_HEIGHT_FRACTION = 1 / 6;

/** Smallest accepted fraction — inclusive. Below this, the section would be too small to use. */
export const MIN_VARS_HEIGHT_FRACTION = 0.05;

/** Largest accepted fraction — inclusive. Above this, the code area would be squeezed out. */
export const MAX_VARS_HEIGHT_FRACTION = 0.5;

/**
 * The limits of both pane settings. Every input is untrusted (settings, webview
 * messages): no method throws on a value from either.
 *
 * Pattern: Adapter (Mapper)
 *
 * @example
 * const layout = new PaneLayout();
 */
export class PaneLayout {
    /**
     * Normalises an untrusted step count — e.g. read from user `settings.json`,
     * which VS Code does not hard-enforce against the `package.json` schema —
     * into a safe, whole, non-negative number of commands to run.
     *
     * Non-finite input (`NaN`, `Infinity`, a non-number) becomes `0`, the
     * safest no-op. A negative count clamps to `0` rather than running a
     * backwards loop. A fractional count truncates towards zero (`3.7` → `3`)
     * rather than rounding, so this never runs a fraction of a command.
     *
     * @param raw - The configured step count; not assumed pre-validated.
     * @returns A whole number `>= 0`.
     * @example
     * layout.steps(3.7);  // 3
     * layout.steps(-2);   // 0
     * layout.steps(NaN);  // 0
     */
    steps(raw: unknown): number {
        if (typeof raw !== 'number' || !Number.isFinite(raw)) { return 0; }
        return Math.max(0, Math.trunc(raw));
    }

    /**
     * Validates an untrusted candidate fraction, rejecting anything outside
     * bounds to the default rather than folding it to the nearest bound.
     *
     * Despite the "clamp" name (matching the config field it validates,
     * `mdArtifacts.mainPane.variablesHeightFraction`), this does **not**
     * clamp to the nearest edge — an out-of-range number is rejected to
     * {@link DEFAULT_VARS_HEIGHT_FRACTION} wholesale, on the theory that a
     * value someone bothered to push out of bounds (or corrupt/mistyped state)
     * is more likely wrong than "close enough". `MIN_VARS_HEIGHT_FRACTION` and
     * `MAX_VARS_HEIGHT_FRACTION` are themselves **accepted** (inclusive bounds).
     * This is the validation boundary for persisted settings and webview
     * messages — both untrusted — so it never throws and never returns a value
     * outside `[MIN_VARS_HEIGHT_FRACTION, MAX_VARS_HEIGHT_FRACTION]`.
     *
     * @param raw - Candidate value of unknown provenance (config, webview message).
     * @returns `raw` unchanged when it is a finite number within bounds;
     *          otherwise {@link DEFAULT_VARS_HEIGHT_FRACTION}.
     *
     * @example
     * layout.heightFraction(0.25);   // → 0.25
     * layout.heightFraction(0);      // → DEFAULT_VARS_HEIGHT_FRACTION (would collapse the section)
     * layout.heightFraction('0.3'); // → DEFAULT_VARS_HEIGHT_FRACTION (wrong type, untrusted input)
     */
    heightFraction(raw: unknown): number {
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
            return DEFAULT_VARS_HEIGHT_FRACTION;
        }
        if (raw < MIN_VARS_HEIGHT_FRACTION || raw > MAX_VARS_HEIGHT_FRACTION) {
            return DEFAULT_VARS_HEIGHT_FRACTION;
        }
        return raw;
    }

    /**
     * Renders an already-clamped fraction as the CSS value for T1's height
     * custom property.
     *
     * `vh`, not `%`: the section's ancestor chain (`body` → `.popup-body` →
     * `#varsSection`, see `preview.render.ts`) declares no definite height on
     * any linked sheet, and a percentage `max-height` against an indefinite
     * containing block computes to `none` (CSS 2.1 §10.7) — the configured
     * value would silently vanish. `vh` is relative to the viewport instead, so
     * it matches T1's own fallback (`calc(100vh / 6)`) and actually applies.
     *
     * Callers must pass a fraction that already went through
     * {@link PaneLayout.heightFraction} — this function does no validation of its
     * own, it only formats.
     *
     * @param fraction - A fraction already within `[MIN_VARS_HEIGHT_FRACTION, MAX_VARS_HEIGHT_FRACTION]`.
     * @returns A CSS `vh` value, e.g. `'25vh'`.
     *
     * @example
     * layout.varsHeightCss(0.25); // → '25vh'
     */
    varsHeightCss(fraction: number): string {
        return `${fraction * 100}vh`;
    }
}
