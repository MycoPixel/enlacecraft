// @vitest-environment jsdom
import { act } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ToolDropdown } from "./ToolDropdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function openDropdown() {
  const trigger = container.querySelector("button");
  expect(trigger).not.toBeNull();
  await act(async () => {
    trigger!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function dropdown(): HTMLDivElement | null {
  return document.body.querySelector<HTMLDivElement>(".tool-dropdown");
}

async function pointerDownOn(target: Element) {
  await act(async () => {
    target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe("ToolDropdown outside-click handling", () => {
  // The NMR and IR reports are opened from rows inside the Analyze menu and
  // portaled to document.body as their own overlays. Before the report
  // overlays were added to menuGuard, a click anywhere in a report counted as
  // "outside the menu": the Analyze menu closed, unmounting the panel that
  // owned the report, and the report vanished under the pointer.
  for (const overlayClass of ["nmr-report-overlay", "ir-report-overlay"]) {
    test(`a click inside .${overlayClass} does not close the menu that opened it`, async () => {
      await act(async () => {
        root.render(
          <ToolDropdown
            title="menu"
            active={false}
            renderContent={() =>
              createPortal(
                <div className={overlayClass}>
                  <button type="button" data-testid="in-report">
                    inside
                  </button>
                </div>,
                document.body,
              )
            }
          >
            <span>trigger</span>
          </ToolDropdown>,
        );
      });

      await openDropdown();
      expect(dropdown()).not.toBeNull();

      const inside = document.body.querySelector('[data-testid="in-report"]')!;
      await pointerDownOn(inside);

      expect(dropdown()).not.toBeNull();
    });
  }

  test("a click genuinely outside still closes the menu", async () => {
    await act(async () => {
      root.render(
        <ToolDropdown title="menu" active={false} renderContent={() => <div>content</div>}>
          <span>trigger</span>
        </ToolDropdown>,
      );
    });

    await openDropdown();
    expect(dropdown()).not.toBeNull();

    await pointerDownOn(document.body);

    expect(dropdown()).toBeNull();
  });
});
