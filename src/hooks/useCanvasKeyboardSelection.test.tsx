// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { atomTag, resolveCanvasNavStep, useCanvasKeyboardSelection } from "./useCanvasKeyboardSelection";
import { useMoleculeStore } from "../store/useMoleculeStore";
import { addAtom, addBond, emptyMolecule } from "../model/molecule";
import type { Molecule } from "../types/chemistry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function chain(): Molecule {
  let mol = emptyMolecule();
  mol = addAtom(mol, "a1", { x: 0, y: 0 }, "C");
  mol = addAtom(mol, "a2", { x: 42, y: 0 }, "O");
  mol = addAtom(mol, "a3", { x: 84, y: 0 }, "N");
  mol = addBond(mol, "b1", "a1", "a2");
  mol = addBond(mol, "b2", "a2", "a3");
  return mol;
}

describe("resolveCanvasNavStep", () => {
  const mol = chain();

  test("starts at the first atom when nothing is selected", () => {
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: null, kind: "atom", key: "ArrowRight", selected: new Set() }),
    ).toEqual({ kind: "atom", id: "a1", index: 0, total: 3 });
  });

  test("moves to the next atom and wraps around", () => {
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: { kind: "atom", id: "a3" }, kind: "atom", key: "ArrowRight", selected: new Set() }),
    ).toMatchObject({ id: "a1", index: 0 });
  });

  test("ArrowLeft starts at the last atom and wraps backwards", () => {
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: null, kind: "atom", key: "ArrowLeft", selected: new Set() }),
    ).toMatchObject({ id: "a3", index: 2 });
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: { kind: "atom", id: "a1" }, kind: "atom", key: "ArrowLeft", selected: new Set() }),
    ).toMatchObject({ id: "a3", index: 2 });
  });

  test("recovers the position from a single pointer selection", () => {
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: null, kind: "atom", key: "ArrowRight", selected: new Set(["a2"]) }),
    ).toMatchObject({ id: "a3", index: 2 });
  });

  test("Home and End jump to the ends", () => {
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: { kind: "atom", id: "a2" }, kind: "atom", key: "Home", selected: new Set() }),
    ).toMatchObject({ id: "a1" });
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: { kind: "atom", id: "a2" }, kind: "atom", key: "End", selected: new Set() }),
    ).toMatchObject({ id: "a3" });
  });

  test("walks bonds when asked", () => {
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: null, kind: "bond", key: "ArrowRight", selected: new Set() }),
    ).toEqual({ kind: "bond", id: "b1", index: 0, total: 2 });
  });

  test("returns null for an empty drawing or an unrelated key", () => {
    expect(
      resolveCanvasNavStep({ molecule: emptyMolecule(), previous: null, kind: "atom", key: "ArrowRight", selected: new Set() }),
    ).toBeNull();
    expect(
      resolveCanvasNavStep({ molecule: mol, previous: null, kind: "atom", key: "a", selected: new Set() }),
    ).toBeNull();
  });
});

describe("atomTag", () => {
  test("uses the element and 1-based drawing order", () => {
    const mol = chain();
    expect(atomTag(mol, "a1")).toBe("C1");
    expect(atomTag(mol, "a3")).toBe("N3");
  });
});

function Harness({ molecule, enabled }: { molecule: Molecule; enabled: boolean }) {
  const onKeyDown = useCanvasKeyboardSelection(molecule, enabled);
  return <svg data-testid="canvas" tabIndex={0} onKeyDown={onKeyDown} />;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    useMoleculeStore.setState({
      molecule: chain(),
      selected: new Set(),
      selectedAnnotationIds: new Set(),
      hoverAtomId: null,
      hoverBondId: null,
      keyboardDrawing: false,
    });
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function press(key: string, init: KeyboardEventInit = {}) {
  const svg = container.querySelector("svg")!;
  act(() => {
    svg.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  });
}

describe("useCanvasKeyboardSelection", () => {
  test("selects the first atom and announces it", () => {
    act(() => root.render(<Harness molecule={useMoleculeStore.getState().molecule} enabled />));
    press("ArrowRight");
    expect([...useMoleculeStore.getState().selected]).toEqual(["a1"]);
    expect(useMoleculeStore.getState().announcement?.key).toBe("a11y.atomSelected");
  });

  test("Shift+ArrowRight walks bonds and selects both end atoms", () => {
    act(() => root.render(<Harness molecule={useMoleculeStore.getState().molecule} enabled />));
    press("ArrowRight", { shiftKey: true });
    expect([...useMoleculeStore.getState().selected].sort()).toEqual(["a1", "a2"]);
    expect(useMoleculeStore.getState().announcement?.key).toBe("a11y.bondSelected");
  });

  test("stays out of the way while keyboard drawing mode is active", () => {
    act(() => {
      useMoleculeStore.setState({ keyboardDrawing: true });
      root.render(<Harness molecule={useMoleculeStore.getState().molecule} enabled />);
    });
    press("ArrowRight");
    expect(useMoleculeStore.getState().selected.size).toBe(0);
  });

  test("does nothing when disabled", () => {
    act(() => root.render(<Harness molecule={useMoleculeStore.getState().molecule} enabled={false} />));
    press("ArrowRight");
    expect(useMoleculeStore.getState().selected.size).toBe(0);
  });
});
