// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { VseprDialog } from "./VseprDialog";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { importSmiles } from "../../io/smilesImport";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // Methanol has two VSEPR centres: carbon has no lone pairs, oxygen has two.
  const { molecule } = importSmiles("CO");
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
    root.render(<VseprDialog onClose={() => {}} />);
  });
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );
  if (!found) throw new Error(`No button labelled "${label}"`);
  return found;
}

function atomTab(tag: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>(".vsepr-atom")].find(
    (element) => element.querySelector(".vsepr-atom__tag")?.textContent === tag,
  );
  if (!found) throw new Error(`No atom tab labelled "${tag}"`);
  return found;
}

describe("VseprDialog", () => {
  test("shows lone-pair dots on the structure preview only when toggled", () => {
    render();
    const image = () => document.querySelector('[role="img"]');
    const dots = () => image()?.querySelectorAll(".structure-preview__lone-pair").length ?? 0;
    const toggle = button("Show lone pairs");

    // Carbon is the default (most substituted) centre and has no lone pairs.
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(dots()).toBe(0);

    act(() => atomTab("O2").click());
    expect(toggle.disabled).toBe(false);
    expect(dots()).toBe(0);

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    // Two lone pairs on oxygen = four dots.
    expect(dots()).toBe(4);
    expect(image()?.getAttribute("aria-label")).toContain("lone pairs drawn");

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(dots()).toBe(0);
    expect(image()?.getAttribute("aria-label")).toBe(
      "Structure of the molecule being analysed",
    );
  });

  test("keeps the selected lone-pair preview attached to the active atom", () => {
    render();
    act(() => atomTab("O2").click());
    act(() => button("Show lone pairs").click());
    expect(document.querySelectorAll(".structure-preview__lone-pair").length).toBe(4);

    // Switching to a centre with no lone pairs hides the dots and disables
    // the toggle, without mutating the drawing in the store.
    act(() => atomTab("C1").click());
    expect(document.querySelectorAll(".structure-preview__lone-pair").length).toBe(0);
    expect(button("Show lone pairs").disabled).toBe(true);
    const molecule = useMoleculeStore.getState().molecule!;
    expect(Object.keys(molecule.atoms)).toHaveLength(2);
  });
});
