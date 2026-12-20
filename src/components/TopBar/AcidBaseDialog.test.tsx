// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AcidBaseDialog } from "./AcidBaseDialog";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { importSmiles } from "../../io/smilesImport";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  const { molecule } = importSmiles("N[C@@H](CCCNC(=N)N)C(=O)O");
  useMoleculeStore.setState({
    language: "en",
    molecule,
    selected: new Set(),
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

function render() {
  act(() => {
    root.render(<AcidBaseDialog onClose={() => {}} />);
  });
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );
  if (!found) throw new Error(`No button labelled "${label}"`);
  return found;
}

describe("AcidBaseDialog structure preview", () => {
  test("switches every group between protonated and deprotonated forms", () => {
    render();
    const protonated = button("Protonated");
    const deprotonated = button("Deprotonated");

    expect(protonated.getAttribute("aria-pressed")).toBe("true");
    expect(deprotonated.getAttribute("aria-pressed")).toBe("false");
    expect(document.body.textContent).toContain("All groups protonated");
    expect(document.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      "Structure with all ionizable groups protonated",
    );

    act(() => deprotonated.click());
    expect(protonated.getAttribute("aria-pressed")).toBe("false");
    expect(deprotonated.getAttribute("aria-pressed")).toBe("true");
    expect(document.body.textContent).toContain("All groups deprotonated");
    expect(document.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      "Structure with all ionizable groups deprotonated",
    );
  });

  test("does not show OpenChemLib's enhanced-stereo tag on chiral arginine", () => {
    render();
    expect(document.body.textContent).not.toContain("&1");
  });
});
