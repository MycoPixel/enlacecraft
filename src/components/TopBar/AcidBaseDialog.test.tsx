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

describe("AcidBaseDialog", () => {
  test("shows every percentage with one shared protonation term and keeps the pH preview", () => {
    render();
    const image = () => document.querySelector('[role="img"]');
    const labels = () =>
      [...document.querySelectorAll(".acidbase-site__bottom > span:first-child")].map(
        (element) => (element.textContent ?? "").trim(),
      );
    const bars = () =>
      [...document.querySelectorAll(".acidbase-site__bar-fill")].map(
        (element) => (element as HTMLElement).style.width,
      );

    const protonated = button("% Protonated");
    const deprotonated = button("% Deprotonated");
    expect(protonated.getAttribute("aria-pressed")).toBe("true");
    expect(deprotonated.getAttribute("aria-pressed")).toBe("false");
    expect(labels().length).toBeGreaterThan(0);
    expect(labels().every((label) => /^\d+% protonated$/.test(label))).toBe(true);
    const initialWidths = bars();
    const initialSvg = image()?.innerHTML;

    expect(document.body.textContent).toContain("Most abundant form at pH 7.4");
    expect(image()?.getAttribute("aria-label")).toBe("Structure at pH 7.4");
    expect(document.body.textContent).toContain("Zwitterion");

    act(() => deprotonated.click());
    expect(protonated.getAttribute("aria-pressed")).toBe("false");
    expect(deprotonated.getAttribute("aria-pressed")).toBe("true");
    expect(labels().every((label) => /^\d+% deprotonated$/.test(label))).toBe(true);
    expect(bars()).not.toEqual(initialWidths);
    // Toggling the percentage wording must not redraw the pH preview.
    expect(image()?.innerHTML).toBe(initialSvg);
    expect(image()?.getAttribute("aria-label")).toBe("Structure at pH 7.4");
  });

  test("does not show OpenChemLib's enhanced-stereo tag on chiral arginine", () => {
    render();
    expect(document.body.textContent).not.toContain("&1");
  });
});
