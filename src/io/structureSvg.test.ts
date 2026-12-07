import { describe, expect, test } from "vitest";
import { importSmiles } from "./smilesImport";
import { moleculeToSvg } from "./structureSvg";
import type { Molecule } from "../types/chemistry";

const molecule = (smiles: string) => importSmiles(smiles).molecule;

describe("moleculeToSvg", () => {
  test("draws a normal structure", () => {
    const svg = moleculeToSvg(molecule("NCC(=O)O"));
    expect(svg).toContain("<svg");
    expect(svg).toContain("</svg>");
    expect(svg).toContain("N");
    expect(svg).toContain("O");
  });

  test("returns null for an empty drawing", () => {
    const empty = { atoms: {}, bonds: {}, hapticBonds: {} } as unknown as Molecule;
    expect(moleculeToSvg(empty)).toBeNull();
  });

  test("returns null when an abbreviated group or query atom is present", () => {
    const mol = molecule("CC");
    const atomId = Object.keys(mol.atoms)[0];
    const grouped: Molecule = {
      ...mol,
      atoms: { ...mol.atoms, [atomId]: { ...mol.atoms[atomId], group: "Ph" } },
    };
    expect(moleculeToSvg(grouped)).toBeNull();

    const query: Molecule = {
      ...mol,
      atoms: {
        ...mol.atoms,
        [atomId]: { ...mol.atoms[atomId], queryProps: { element: "C N O" } },
      },
    };
    expect(moleculeToSvg(query)).toBeNull();
  });
});
