import { useMemo, useState } from "react";
import { useMoleculeStore } from "../store/useMoleculeStore";
import {
  moleculeScopes,
  scopeIndexForSelection,
  type ScopedMolecule,
} from "../model/moleculeScope";

export interface MoleculeScopeState {
  /** Every connected molecule in the drawing, in left-to-right order. */
  scopes: ScopedMolecule[];
  /** The one currently being analysed, or null for an empty drawing. */
  scope: ScopedMolecule | null;
  /** Index of `scope` in `scopes`; -1 when there are no molecules. */
  index: number;
  /** Explicitly pick a molecule. Selection alone is followed until then. */
  choose: (index: number) => void;
}

/**
 * Scopes a teaching panel to one connected molecule.
 *
 * A panel starts on the fragment containing the canvas selection, or on the
 * first fragment when nothing is selected. Choosing a fragment explicitly
 * pins the panel there for the rest of the dialog's lifetime, so selecting a
 * site or centre inside it (which moves the canvas selection) cannot bounce
 * the analysis somewhere else.
 */
export function useMoleculeScope(): MoleculeScopeState {
  const molecule = useMoleculeStore((s) => s.molecule);
  const selected = useMoleculeStore((s) => s.selected);

  const scopes = useMemo(() => moleculeScopes(molecule), [molecule]);
  const selectedIndex = useMemo(
    () => scopeIndexForSelection(scopes, selected),
    [scopes, selected],
  );
  const [chosenIndex, setChosenIndex] = useState<number | null>(null);

  // A drawing edit can remove the chosen fragment. Falling back rather than
  // keeping a stale index means the panel always shows a molecule that
  // still exists.
  const index =
    chosenIndex !== null && chosenIndex < scopes.length ? chosenIndex : selectedIndex;

  return {
    scopes,
    scope: scopes[index] ?? null,
    index: scopes.length > 0 ? index : -1,
    choose: setChosenIndex,
  };
}
