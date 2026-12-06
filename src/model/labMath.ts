/**
 * Small, pure lab-arithmetic helpers behind the teaching lab calculator.
 *
 * Deliberately arithmetic-only: every function returns `null` for input it
 * cannot interpret (zero volume, negative mass, non-finite numbers) instead of
 * NaN or Infinity, so the dialog can say "enter positive numbers" rather than
 * printing a broken result. Keeping the math here also means the same function
 * is tested without a DOM.
 */

function positive(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function nonNegative(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** n = m / M */
export function molesFromMass(massG: number, molarMassGPerMol: number): number | null {
  if (!nonNegative(massG) || !positive(molarMassGPerMol)) return null;
  return massG / molarMassGPerMol;
}

/** m = n × M */
export function massFromMoles(moles: number, molarMassGPerMol: number): number | null {
  if (!nonNegative(moles) || !positive(molarMassGPerMol)) return null;
  return moles * molarMassGPerMol;
}

/** c = n / V, with V in litres. */
export function molarityFrom(moles: number, volumeL: number): number | null {
  if (!nonNegative(moles) || !positive(volumeL)) return null;
  return moles / volumeL;
}

/** n = c × V */
export function molesFromMolarity(molarity: number, volumeL: number): number | null {
  if (!nonNegative(molarity) || !positive(volumeL)) return null;
  return molarity * volumeL;
}

/** V = n / c */
export function volumeFromMoles(moles: number, molarity: number): number | null {
  if (!nonNegative(moles) || !positive(molarity)) return null;
  return moles / molarity;
}

/**
 * C₁V₁ = C₂V₂, solved for the final volume V₂.
 *
 * Volume units cancel, so initial and final volumes only need to share a
 * unit — the dialog uses mL for both, which is what a bench protocol reads.
 */
export function dilutionFinalVolume(c1: number, v1: number, c2: number): number | null {
  if (!positive(c1) || !positive(v1) || !positive(c2)) return null;
  return (c1 * v1) / c2;
}

/** C₁V₁ = C₂V₂, solved for the final concentration C₂. */
export function dilutionFinalConcentration(c1: number, v1: number, v2: number): number | null {
  if (!positive(c1) || !positive(v1) || !positive(v2)) return null;
  return (c1 * v1) / v2;
}

export interface LimitingReagentResult {
  /** Which reactant runs out first; "both" when the mixture is stoichiometric. */
  limiting: "a" | "b" | "both";
  /**
   * Extent of reaction in "reaction units": how many times the balanced
   * equation runs. Product moles = extent × product coefficient.
   */
  extent: number;
  aConsumed: number;
  bConsumed: number;
  /** Unreacted amount left over, after the limiting reactant is exhausted. */
  aRemaining: number;
  bRemaining: number;
}

/**
 * For `a A + b B → products`, finds the limiting reactant from the amounts
 * actually present.
 *
 * A reactant is limiting when its moles-per-coefficient ratio is smallest.
 * The "both" case is decided with a relative tolerance rather than exact
 * equality, because 0.1 + 0.2-style float input rarely lands on a perfect
 * tie even when the bench amounts are stoichiometric.
 */
export function limitingReagent(
  aMoles: number,
  aCoefficient: number,
  bMoles: number,
  bCoefficient: number,
): LimitingReagentResult | null {
  if (!nonNegative(aMoles) || !positive(aCoefficient)) return null;
  if (!nonNegative(bMoles) || !positive(bCoefficient)) return null;

  const aRatio = aMoles / aCoefficient;
  const bRatio = bMoles / bCoefficient;
  const extent = Math.min(aRatio, bRatio);
  const tolerance = Math.max(1e-9, extent * 1e-9);
  const tie = Math.abs(aRatio - bRatio) <= tolerance;

  const limiting: LimitingReagentResult["limiting"] = tie ? "both" : aRatio < bRatio ? "a" : "b";

  return {
    limiting,
    extent,
    aConsumed: extent * aCoefficient,
    bConsumed: extent * bCoefficient,
    aRemaining: Math.max(0, aMoles - extent * aCoefficient),
    bRemaining: Math.max(0, bMoles - extent * bCoefficient),
  };
}

/** Percent yield = actual / theoretical × 100. */
export function percentYield(actual: number, theoretical: number): number | null {
  if (!nonNegative(actual) || !positive(theoretical)) return null;
  return (actual / theoretical) * 100;
}

/**
 * Rounds for display while keeping the requested number of significant
 * figures. Small values keep their leading zeros ("0.0500"), large ones fall
 * back to exponential notation so the digit count stays honest.
 */
export function toSignificantFigures(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  if (digits < 1) return String(value);

  const magnitude = Math.abs(value);
  const exponent = Math.floor(Math.log10(magnitude));
  if (exponent >= -3 && exponent < 6) {
    const rounded = Number(value.toPrecision(digits));
    if (Math.abs(rounded) >= 1) return String(rounded);
    return rounded.toFixed(Math.max(0, -exponent + digits - 1));
  }
  return value.toExponential(digits - 1);
}
