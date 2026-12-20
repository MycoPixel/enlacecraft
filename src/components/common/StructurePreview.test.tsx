// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { StructurePreview } from "./StructurePreview";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  useMoleculeStore.setState({ language: "en" });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(svg: string | null) {
  act(() => {
    root.render(
      <StructurePreview
        title="Preview"
        alt="Structure"
        svg={svg}
        unavailable="Not available"
        badge="Zwitterion"
      />,
    );
  });
}

function button(label: string): HTMLButtonElement {
  return container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
}

describe("StructurePreview zoom", () => {
  test("shows zoom controls only when a drawing is available", () => {
    render(null);
    expect(container.querySelector(".structure-preview__zoom")).toBeNull();
    expect(container.textContent).toContain("Not available");

    render("<svg viewBox='0 0 10 10'></svg>");
    expect(container.querySelector(".structure-preview__zoom")).not.toBeNull();
    expect(container.querySelector(".structure-preview__zoom-level")?.textContent).toBe("100%");
  });

  test("zooms the frame in, back out and resets to fit", () => {
    render("<svg viewBox='0 0 10 10'></svg>");
    const frame = () => container.querySelector(".structure-preview__zoom-frame") as HTMLElement;
    const level = () => container.querySelector(".structure-preview__zoom-level")?.textContent;

    expect(button("Zoom out").disabled).toBe(true);
    expect(button("Fit to view").disabled).toBe(true);
    expect(frame().style.width).toBe("100%");

    act(() => button("Zoom in").click());
    expect(level()).toBe("125%");
    expect(frame().style.width).toBe("125%");
    expect(frame().style.height).toBe("125%");
    expect(container.querySelector(".structure-preview__canvas--zoomed")).not.toBeNull();
    expect(button("Zoom out").disabled).toBe(false);
    expect(button("Fit to view").disabled).toBe(false);

    act(() => button("Zoom out").click());
    expect(level()).toBe("100%");
    expect(button("Zoom out").disabled).toBe(true);

    act(() => button("Zoom in").click());
    act(() => button("Zoom in").click());
    expect(level()).toBe("156%"); // 1.5625 rounded to whole percent
    act(() => button("Fit to view").click());
    expect(level()).toBe("100%");
    expect(container.querySelector(".structure-preview__canvas--zoomed")).toBeNull();
  });
});
