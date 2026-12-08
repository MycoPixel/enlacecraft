// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { MechanismCheckDialog } from "./MechanismCheckDialog";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { addAtom, emptyMolecule } from "../../model/molecule";
import type { Annotation, ArrowAnnotation, Molecule } from "../../types/chemistry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function twoCarbons(): Molecule {
  let mol = emptyMolecule();
  mol = addAtom(mol, "c1", { x: 0, y: 0 }, "C");
  mol = addAtom(mol, "c2", { x: 60, y: 0 }, "C");
  return mol;
}

const ARROW: ArrowAnnotation = {
  id: "arrow1",
  kind: "arrow",
  x1: 0,
  y1: 0,
  x2: 60,
  y2: 0,
  variant: "curved",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    useMoleculeStore.setState({
      language: "en",
      molecule: twoCarbons(),
      annotations: {},
    });
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

function render() {
  act(() => {
    root.render(<MechanismCheckDialog onClose={() => {}} />);
  });
}

function bodyText(): string {
  return document.body.textContent ?? "";
}

describe("MechanismCheckDialog", () => {
  test("explains that there is nothing to check when no mechanism arrows exist", () => {
    render();
    expect(bodyText()).toContain("no curved or fishhook arrows");
  });

  test("lists a warning for an arrow with no visible electron source", () => {
    act(() => {
      useMoleculeStore.setState({ annotations: { arrow1: ARROW } as Record<string, Annotation> });
    });
    render();
    const text = bodyText();
    expect(text).toContain("Arrow 1");
    expect(text).toContain("no lone pair, bond or negative charge");
    expect(text).toContain("Select arrow");
  });
});
