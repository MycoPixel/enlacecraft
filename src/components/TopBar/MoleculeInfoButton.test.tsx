// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { emptyMolecule } from "../../model/molecule";
import { MoleculeInfoButton } from "./MoleculeInfoButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let originalScrollHeight: PropertyDescriptor | undefined;
// jsdom has no layout, so every element reports scrollHeight 0. Give the
// popover a realistic content height: the place-above/below decision is the
// thing under test, not jsdom's measurement.
const PANEL_CONTENT_HEIGHT = 500;

function setViewportHeight(height: number) {
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

/** Gives the trigger the rect it would have as a row near the bottom of the Analyze menu. */
function placeTrigger(rect: { top: number; bottom: number; left: number; right: number }) {
  const wrapper = container.querySelector<HTMLElement>(".molecule-info");
  if (!wrapper) throw new Error("molecule-info wrapper not found");
  wrapper.getBoundingClientRect = () =>
    ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
  return wrapper;
}

async function openPanel(wrapper: HTMLElement) {
  const trigger = wrapper.querySelector("button");
  expect(trigger).not.toBeNull();
  await act(async () => {
    trigger!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const panel = document.body.querySelector<HTMLDivElement>(".molecule-info-dropdown");
  if (!panel) throw new Error("molecule-info panel did not open");
  return panel;
}

beforeEach(() => {
  originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList?.contains("molecule-info-dropdown") ? PANEL_CONTENT_HEIGHT : 0;
    },
  });
  setViewportHeight(768);
  useMoleculeStore.setState({ molecule: emptyMolecule(), selected: new Set(), language: "en" });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  if (originalScrollHeight) {
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", originalScrollHeight);
  } else {
    delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
  }
});

describe("molecule info popover placement", () => {
  test("opens above a trigger near the bottom of the viewport instead of past the edge", async () => {
    await act(async () => {
      root.render(<MoleculeInfoButton variant="menu-row" label="Molecule info" />);
    });

    // The row sits low on screen (the Analyze list is long). Anchoring below
    // it put almost all of a 500px panel off the bottom.
    const wrapper = placeTrigger({ top: 690, bottom: 700, left: 100, right: 300 });
    const panel = await openPanel(wrapper);

    // 690 - 6 - 500, so the panel's bottom edge stays just above the row.
    expect(panel.style.top).toBe("184px");
    // Capped to the room above the trigger (690 - 6 - 8).
    expect(panel.style.maxHeight).toBe("676px");
  });

  test("still opens below a trigger with plenty of room underneath", async () => {
    await act(async () => {
      root.render(<MoleculeInfoButton variant="menu-row" label="Molecule info" />);
    });

    const wrapper = placeTrigger({ top: 40, bottom: 50, left: 100, right: 300 });
    const panel = await openPanel(wrapper);

    expect(panel.style.top).toBe("56px");
    // 768 - 56 - 8: the whole space below the trigger, so the existing
    // max-height CSS isn't the limiting factor here.
    expect(panel.style.maxHeight).toBe("704px");
  });
});
