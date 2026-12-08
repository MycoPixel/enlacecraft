import { describe, expect, test } from "vitest";
import { importSmiles } from "../io/smilesImport";
import { addAtom, addHapticBond, emptyMolecule } from "./molecule";
import { isOverValent, overValentAtomIds, usedValence } from "./valence";

/**
 * A small regression corpus of molecules a chemistry class actually uses.
 *
 * The valence model is deliberately a simplified organic-chemistry
 * approximation, so the value of these tests is not that every exotic
 * bonding mode is understood — it's that the common teaching cases keep
 * producing no false "over-valent" warnings as the model grows. The caffeine
 * IR false-positive came from exactly this kind of gap.
 *
 * Ferrocene is assembled explicitly with a haptic bond: SMILES import leaves
 * the metal and the Cp rings as separate fragments, which would not exercise
 * the haptic-bond path at all.
 */
const CORPUS: { name: string; smiles: string }[] = [
  { name: "caffeine", smiles: "Cn1c(=O)c2c(ncn2C)n(C)c1=O" },
  { name: "aspirin", smiles: "CC(=O)Oc1ccccc1C(=O)O" },
  { name: "sulfate", smiles: "[O-]S(=O)(=O)[O-]" },
  { name: "sulfuric acid", smiles: "OS(=O)(=O)O" },
  { name: "glucose", smiles: "OC[C@H]1OC(O)[C@H](O)[C@@H](O)[C@@H]1O" },
];

describe("teaching-molecule valence corpus", () => {
  test.each(CORPUS)("$name imports without over-valence false positives", ({ smiles }) => {
    const { molecule } = importSmiles(smiles);
    expect(Object.keys(molecule.atoms).length).toBeGreaterThan(0);
    expect(overValentAtomIds(molecule)).toEqual([]);
  });

  test("sulfate resolves sulfur's expanded valence instead of flagging it", () => {
    const { molecule } = importSmiles("[O-]S(=O)(=O)[O-]");
    const sulfur = Object.values(molecule.atoms).find((atom) => atom.element === "S");
    expect(sulfur).toBeDefined();
    expect(usedValence(molecule, sulfur!.id)).toBe(6);
    expect(isOverValent(molecule, sulfur!.id)).toBe(false);
  });

  test("ferrocene with a haptic bond has no over-valent atoms", () => {
    let molecule = emptyMolecule();
    molecule = addAtom(molecule, "fe", { x: 0, y: 0 }, "Fe");
    const ringA = ["a1", "a2", "a3", "a4", "a5"];
    const ringB = ["b1", "b2", "b3", "b4", "b5"];
    for (const [index, id] of [...ringA, ...ringB].entries()) {
      molecule = addAtom(molecule, id, { x: index * 20, y: index * 10 }, "C");
    }
    molecule = addHapticBond(molecule, "haptic-a", "fe", ringA);
    molecule = addHapticBond(molecule, "haptic-b", "fe", ringB);

    expect(overValentAtomIds(molecule)).toEqual([]);
  });
});
