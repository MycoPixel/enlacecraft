import { describe, expect, test } from "vitest";
import type { Annotation, ArrowAnnotation, Molecule } from "../types/chemistry";
import { addAtom, addBond, emptyMolecule, setAtomLonePairs, toggleAtomRadical } from "../model/molecule";
import type { Element } from "../types/chemistry";
import { validateMechanismArrows } from "./mechanismArrows";

function atom(mol: Molecule, id: string, x: number, y: number, element: Element) {
  return addAtom(mol, id, { x, y }, element);
}

function arrow(id: string, x1: number, y1: number, x2: number, y2: number, extra: Partial<ArrowAnnotation> = {}): ArrowAnnotation {
  return { id, kind: "arrow", x1, y1, x2, y2, variant: "curved", ...extra };
}

function validate(mol: Molecule, arrows: ArrowAnnotation[]) {
  const annotations: Record<string, Annotation> = Object.fromEntries(arrows.map((a) => [a.id, a]));
  return validateMechanismArrows(mol, annotations);
}

/** N with one lone pair on the left and a C=O carbon to its right, used as
 * the "valid nucleophilic attack" fixture. Carbon uses three of its four
 * bonding sites, so the target is not saturated. */
function donorAndCarbonyl() {
  let mol = emptyMolecule();
  mol = atom(mol, "n", 0, 0, "N");
  mol = setAtomLonePairs(mol, "n", 1);
  mol = atom(mol, "h1", -42, 0, "H");
  mol = addBond(mol, "n-h1", "n", "h1");
  mol = atom(mol, "c", 60, 0, "C");
  mol = atom(mol, "o", 60, 42, "O");
  mol = addBond(mol, "c=o", "c", "o", 2);
  mol = atom(mol, "c2", 60, -42, "C");
  mol = addBond(mol, "c-c2", "c", "c2");
  return mol;
}

describe("validateMechanismArrows", () => {
  test("accepts a lone-pair attack on a carbonyl carbon", () => {
    const result = validate(donorAndCarbonyl(), [arrow("a1", 0, 0, 60, 0)]);
    expect(result.arrowCount).toBe(1);
    expect(result.issues).toEqual([]);
    expect(result.bindings[0].source).toMatchObject({ kind: "lonePair", atomId: "n" });
    expect(result.bindings[0].target).toMatchObject({ kind: "atom", atomId: "c" });
  });

  test("ignores ordinary reaction arrows", () => {
    const result = validate(donorAndCarbonyl(), [
      arrow("a1", 0, 0, 60, 0, { variant: "forward", barb: "full" }),
    ]);
    expect(result.arrowCount).toBe(0);
    expect(result.issues).toEqual([]);
  });

  test("flags an endpoint in empty space", () => {
    const result = validate(donorAndCarbonyl(), [arrow("a1", 0, 300, 60, 0)]);
    expect(result.issues.map((i) => i.code)).toContain("unboundSource");
  });

  test("flags a tail on a bare atom with no electrons shown", () => {
    let mol = emptyMolecule();
    mol = atom(mol, "c", 0, 0, "C");
    mol = atom(mol, "c2", 60, 0, "C");
    const result = validate(mol, [arrow("a1", 0, 0, 60, 0)]);
    expect(result.issues.map((i) => i.code)).toContain("noElectronSource");
  });

  test("flags a fishhook that does not start at a radical or bond", () => {
    let mol = emptyMolecule();
    mol = atom(mol, "c", 0, 0, "C");
    mol = atom(mol, "c2", 60, 0, "C");
    const result = validate(mol, [arrow("a1", 0, 0, 60, 0, { barb: "single" })]);
    expect(result.issues.map((i) => i.code)).toContain("fishhookWithoutRadical");
  });

  test("accepts a fishhook from a radical", () => {
    let mol = emptyMolecule();
    mol = atom(mol, "c", 0, 0, "C");
    mol = toggleAtomRadical(mol, "c");
    mol = atom(mol, "c2", 60, 0, "C");
    const result = validate(mol, [arrow("a1", 0, 0, 60, 0, { barb: "single" })]);
    expect(result.issues).toEqual([]);
  });

  test("flags a full arrow that starts at a radical", () => {
    let mol = emptyMolecule();
    mol = atom(mol, "c", 0, 0, "C");
    mol = toggleAtomRadical(mol, "c");
    mol = atom(mol, "c2", 60, 0, "C");
    const result = validate(mol, [arrow("a1", 0, 0, 60, 0)]);
    expect(result.issues.map((i) => i.code)).toContain("fullArrowFromRadical");
  });

  test("flags an arrow whose ends resolve to the same atom", () => {
    let mol = emptyMolecule();
    mol = atom(mol, "c", 0, 0, "C");
    mol = setAtomLonePairs(mol, "c", 1);
    const result = validate(mol, [arrow("a1", 0, 0, 10, 0)]);
    expect(result.issues.map((i) => i.code)).toContain("sourceEqualsTarget");
  });

  test("flags more electrons drawn from one lone pair than it has", () => {
    let mol = donorAndCarbonyl();
    mol = atom(mol, "c3", 60, -60, "C");
    const result = validate(mol, [arrow("a1", 0, 0, 60, 0), arrow("a2", 0, 0, 60, -60)]);
    expect(result.issues.filter((i) => i.code === "sourceOverused")).toHaveLength(1);
  });

  test("hints when a full-valence atom is the target", () => {
    let mol = emptyMolecule();
    mol = atom(mol, "n", 0, 0, "N");
    mol = setAtomLonePairs(mol, "n", 1);
    mol = atom(mol, "h", -42, 0, "H");
    mol = addBond(mol, "n-h", "n", "h");
    mol = atom(mol, "c", 60, 0, "C");
    // Four single bonds fill carbon's valence without relying on implicit H
    // (usedValence counts explicit bonds only).
    for (const [i, [dx, dy]] of [[42, 0], [-42, 0], [0, 42], [0, -42]].entries()) {
      mol = atom(mol, `c${i}`, 60 + dx, dy, "C");
      mol = addBond(mol, `c-c${i}`, "c", `c${i}`);
    }
    const result = validate(mol, [arrow("a1", 0, 0, 60, 0)]);
    const saturated = result.issues.find((i) => i.code === "targetSaturated");
    expect(saturated?.severity).toBe("info");
  });
});
