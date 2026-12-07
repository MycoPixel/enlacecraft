import { describe, expect, test } from "vitest";
import { importSmiles } from "../io/smilesImport";
import { moleculeScopes, scopeIndexForSelection } from "./moleculeScope";
import type { Molecule } from "../types/chemistry";

const molecule = (smiles: string) => importSmiles(smiles).molecule;

function sodiumScopeIndex(scopes: ReturnType<typeof moleculeScopes>): number {
  return scopes.findIndex((scope) =>
    Object.values(scope.molecule.atoms).some((atom) => atom.element === "Na"),
  );
}

describe("moleculeScopes", () => {
  test("returns one scope for a single connected molecule", () => {
    const scopes = moleculeScopes(molecule("NCC(=O)O"));
    expect(scopes).toHaveLength(1);
    expect(scopes[0].formula).toBe("C2H5NO2");
    expect(scopes[0].atomIds).toHaveLength(5);
    expect(Object.keys(scopes[0].molecule.atoms)).toHaveLength(5);
  });

  test("splits a salt into separate molecules and keeps ids and coordinates", () => {
    const mol = molecule("CC(=O)[O-].[Na+]");
    const scopes = moleculeScopes(mol);
    expect(scopes).toHaveLength(2);
    expect(scopes.map((scope) => scope.formula).sort()).toEqual(["C2H3O2", "Na"]);
    for (const scope of scopes) {
      for (const id of scope.atomIds) {
        expect(scope.molecule.atoms[id]).toBe(mol.atoms[id]);
      }
      for (const bond of Object.values(scope.molecule.bonds)) {
        expect(scope.atomIds).toContain(bond.a1);
        expect(scope.atomIds).toContain(bond.a2);
      }
    }
  });

  test("returns no scopes for an empty drawing", () => {
    const empty = { atoms: {}, bonds: {}, hapticBonds: {} } as unknown as Molecule;
    expect(moleculeScopes(empty)).toEqual([]);
  });
});

describe("scopeIndexForSelection", () => {
  test("follows the molecule containing the selected atom", () => {
    const scopes = moleculeScopes(molecule("CC(=O)[O-].[Na+]"));
    const sodiumIndex = sodiumScopeIndex(scopes);
    expect(sodiumIndex).toBeGreaterThanOrEqual(0);
    const sodium = Object.values(scopes[sodiumIndex].molecule.atoms).find(
      (atom) => atom.element === "Na",
    )!;
    expect(scopeIndexForSelection(scopes, new Set([sodium.id]))).toBe(sodiumIndex);
  });

  test("falls back to the first molecule with no selection or an unknown id", () => {
    const scopes = moleculeScopes(molecule("CC(=O)[O-].[Na+]"));
    expect(scopeIndexForSelection(scopes, new Set())).toBe(0);
    expect(scopeIndexForSelection(scopes, new Set(["missing"]))).toBe(0);
  });

  test("a selection spanning two molecules still resolves to one", () => {
    const scopes = moleculeScopes(molecule("CC(=O)[O-].[Na+]"));
    const sodiumIndex = sodiumScopeIndex(scopes);
    const otherIndex = sodiumIndex === 0 ? 1 : 0;
    const selected = new Set([scopes[otherIndex].atomIds[0], scopes[sodiumIndex].atomIds[0]]);
    // First match in drawing order — the panel must never average the two.
    expect(scopeIndexForSelection(scopes, selected)).toBe(Math.min(otherIndex, sodiumIndex));
  });
});
