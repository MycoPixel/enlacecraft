import { useCallback, useRef, type KeyboardEvent } from "react";
import type { Molecule } from "../types/chemistry";
import { useMoleculeStore } from "../store/useMoleculeStore";

/**
 * Keyboard selection for the canvas.
 *
 * The canvas is a single focusable `role="img"`, so a screen-reader or
 * keyboard-only user has no way to reach an individual atom. Left/Right (or
 * Up/Down) walk the drawing's atoms in insertion order and select each one;
 * holding Shift walks bonds instead. Home/End jump to the ends. Selection is
 * the *real* store selection, not a separate highlight, so the atom label
 * editor and the panels act on whatever was just announced.
 *
 * This deliberately does not fight the keyboard drawing mode
 * (useKeyboardDrawing): that hook captures arrow keys while it is active, so
 * the canvas handler bails out whenever `keyboardDrawing` is on.
 */

export interface CanvasNavCursor {
  kind: "atom" | "bond";
  id: string;
}

export interface CanvasNavStep {
  kind: "atom" | "bond";
  id: string;
  index: number;
  total: number;
}

/** `E1`, `C3`, … — a stable, 1-based tag in the same drawing order the
 *  structure description and teaching panels use. */
export function atomTag(mol: Molecule, atomId: string): string {
  const index = Object.keys(mol.atoms).indexOf(atomId);
  return `${mol.atoms[atomId]?.element ?? "?"}${index + 1}`;
}

/**
 * Pure navigation step, split out from the DOM handler so it can be tested
 * without an SVG. Returns null when there is nothing to select.
 */
export function resolveCanvasNavStep(args: {
  molecule: Molecule;
  previous: CanvasNavCursor | null;
  kind: "atom" | "bond";
  key: string;
  selected: Set<string>;
}): CanvasNavStep | null {
  const { molecule, previous, kind, key, selected } = args;
  const ids = kind === "atom" ? Object.keys(molecule.atoms) : Object.keys(molecule.bonds);
  if (ids.length === 0) return null;

  let index = previous?.kind === kind ? ids.indexOf(previous.id) : -1;

  // Recover the current position when selection was changed by a pointer, a
  // panel row or undo rather than by this handler.
  if (index < 0) {
    if (kind === "atom" && selected.size === 1) {
      index = ids.indexOf([...selected][0]);
    } else if (kind === "bond") {
      index = ids.findIndex((id) => {
        const bond = molecule.bonds[id];
        return bond && selected.has(bond.a1) && selected.has(bond.a2);
      });
    }
  }

  if (key === "Home") index = 0;
  else if (key === "End") index = ids.length - 1;
  else if (key === "ArrowRight" || key === "ArrowDown") index = index < 0 ? 0 : (index + 1) % ids.length;
  else if (key === "ArrowLeft" || key === "ArrowUp") index = index < 0 ? ids.length - 1 : (index - 1 + ids.length) % ids.length;
  else return null;

  return { kind, id: ids[index], index, total: ids.length };
}

/** Installs the canvas keydown behaviour and returns the handler. */
export function useCanvasKeyboardSelection(molecule: Molecule, enabled: boolean) {
  const cursorRef = useRef<CanvasNavCursor | null>(null);

  return useCallback(
    (e: KeyboardEvent<SVGSVGElement>) => {
      if (!enabled || useMoleculeStore.getState().keyboardDrawing) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const kind: "atom" | "bond" = e.shiftKey ? "bond" : "atom";
      const state = useMoleculeStore.getState();
      const step = resolveCanvasNavStep({
        molecule,
        previous: cursorRef.current,
        kind,
        key: e.key,
        selected: state.selected,
      });
      if (!step) return;

      e.preventDefault();
      e.stopPropagation();
      cursorRef.current = { kind: step.kind, id: step.id };

      if (step.kind === "atom") {
        state.setSelected(new Set([step.id]));
        state.announce("a11y.atomSelected", {
          atom: atomTag(molecule, step.id),
          index: step.index + 1,
          total: step.total,
        });
      } else {
        const bond = molecule.bonds[step.id];
        state.setSelected(new Set([bond.a1, bond.a2]));
        state.announce("a11y.bondSelected", {
          bond: `${atomTag(molecule, bond.a1)}–${atomTag(molecule, bond.a2)}`,
          index: step.index + 1,
          total: step.total,
        });
      }
    },
    [molecule, enabled],
  );
}
