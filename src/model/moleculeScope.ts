import type { Molecule } from "../types/chemistry";
import { computeFormula, findConnectedFragments } from "./valence";
import { subMolecule } from "./molecule";

/**
 * One connected molecule from a drawing, ready to hand to a teaching panel.
 *
 * The VSEPR and pH panels describe a single molecule, but a canvas can hold
 * several (a salt, a reaction's starting materials, two examples side by
 * side). Summing them would be meaningless — a lone sodium ion has no VSEPR
 * centre and contributes only a fixed charge to a pH readout — so both panels
 * analyse exactly one connected fragment at a time.
 */
export interface ScopedMolecule {
  /** Atom ids in the source drawing, in the fragment's own order. */
  atomIds: string[];
  /** The induced subgraph: same ids and coordinates, so canvas selection
   *  still points at the right atoms. */
  molecule: Molecule;
  /** Formula with implicit hydrogens, used as the picker's label. */
  formula: string;
}

/**
 * Every connected molecule in `mol`, in the drawing's left-to-right order.
 * Empty fragments are dropped so a blank canvas produces no scopes at all.
 */
export function moleculeScopes(mol: Molecule): ScopedMolecule[] {
  return findConnectedFragments(mol)
    .map((atomIds) => ({
      atomIds,
      molecule: subMolecule(mol, atomIds),
      formula: computeFormula(mol, atomIds),
    }))
    .filter((scope) => Object.keys(scope.molecule.atoms).length > 0);
}

/**
 * The index of the scope containing the current canvas selection, falling
 * back to the first molecule when nothing selected belongs to this drawing.
 *
 * This lets "select an atom, open the panel" do the obvious thing without a
 * second choice, while a selection spanning both molecules still resolves to
 * one — the panel never analyses a mixture.
 */
export function scopeIndexForSelection(
  scopes: readonly ScopedMolecule[],
  selected: Iterable<string>,
): number {
  const selectedIds = new Set(selected);
  if (selectedIds.size === 0) return 0;
  const index = scopes.findIndex((scope) =>
    scope.atomIds.some((id) => selectedIds.has(id)),
  );
  return index >= 0 ? index : 0;
}
