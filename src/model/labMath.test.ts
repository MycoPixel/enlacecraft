import { describe, expect, test } from "vitest";
import {
  dilutionFinalConcentration,
  dilutionFinalVolume,
  limitingReagent,
  massFromMoles,
  molarityFrom,
  molesFromMolarity,
  molesFromMass,
  percentYield,
  toSignificantFigures,
  volumeFromMoles,
} from "./labMath";

describe("moles, mass and molarity", () => {
  test("converts mass to moles", () => {
    expect(molesFromMass(18, 18)).toBe(1);
    expect(molesFromMass(9, 18)).toBe(0.5);
  });

  test("converts moles to mass", () => {
    expect(massFromMoles(0.5, 58.44)).toBeCloseTo(29.22);
  });

  test("computes molarity and the reverse", () => {
    expect(molarityFrom(0.5, 2)).toBe(0.25);
    expect(molesFromMolarity(0.25, 2)).toBe(0.5);
    expect(volumeFromMoles(0.5, 0.25)).toBe(2);
  });

  test("rejects division by zero and negative amounts", () => {
    expect(molesFromMass(1, 0)).toBeNull();
    expect(molesFromMass(-1, 18)).toBeNull();
    expect(molarityFrom(1, 0)).toBeNull();
    expect(volumeFromMoles(1, 0)).toBeNull();
  });
});

describe("dilution", () => {
  test("solves for the final volume", () => {
    expect(dilutionFinalVolume(1, 10, 0.1)).toBe(100);
  });

  test("solves for the final concentration", () => {
    expect(dilutionFinalConcentration(1, 10, 100)).toBe(0.1);
  });

  test("rejects a zero concentration or volume", () => {
    expect(dilutionFinalVolume(1, 10, 0)).toBeNull();
    expect(dilutionFinalConcentration(1, 10, 0)).toBeNull();
  });
});

describe("limitingReagent", () => {
  test("picks the reactant with the smaller mole-per-coefficient ratio", () => {
    // 2 H2 + O2 -> 2 H2O: 3 mol H2 and 2 mol O2, so H2 is limiting.
    const result = limitingReagent(3, 2, 2, 1);
    expect(result).not.toBeNull();
    if (!result) return;
    expect(result.limiting).toBe("a");
    expect(result.extent).toBe(1.5);
    expect(result.aConsumed).toBe(3);
    expect(result.bConsumed).toBe(1.5);
    expect(result.bRemaining).toBe(0.5);
  });

  test("detects a stoichiometric mixture", () => {
    const result = limitingReagent(4, 2, 2, 1);
    expect(result?.limiting).toBe("both");
    expect(result?.aRemaining).toBe(0);
    expect(result?.bRemaining).toBe(0);
  });

  test("rejects a non-positive coefficient", () => {
    expect(limitingReagent(1, 0, 1, 1)).toBeNull();
    expect(limitingReagent(-1, 1, 1, 1)).toBeNull();
  });
});

describe("percentYield", () => {
  test("computes yield and allows an over-unity result", () => {
    expect(percentYield(4.5, 5)).toBe(90);
    expect(percentYield(11, 10)).toBeCloseTo(110);
  });

  test("rejects a zero theoretical yield", () => {
    expect(percentYield(1, 0)).toBeNull();
  });
});

describe("toSignificantFigures", () => {
  test("keeps the requested number of significant figures", () => {
    expect(toSignificantFigures(1.2345, 3)).toBe("1.23");
    expect(toSignificantFigures(0.05, 3)).toBe("0.0500");
    expect(toSignificantFigures(1234, 3)).toBe("1230");
    expect(toSignificantFigures(0, 3)).toBe("0");
  });

  test("uses exponential notation for very small values", () => {
    expect(toSignificantFigures(0.0000123, 3)).toBe("1.23e-5");
  });
});
