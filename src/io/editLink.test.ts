import { describe, expect, it } from "vitest";
import { applyEditLinkFromLocation, readEditTokenFromLocation } from "./editLink";
import { encodeShareProject } from "./shareLink";
import type { ProjectFile } from "./project";

const project: ProjectFile = {
  version: 2,
  activeTabId: "t",
  tabs: [
    {
      id: "t",
      title: "SN2",
      molecule: {
        atoms: { a: { id: "a", x: 10, y: 10, element: "O", charge: -1, lonePairs: 3 } },
        bonds: {},
        hapticBonds: {},
        aromaticRingDisplays: {},
      },
      annotations: {
        n: { id: "n", kind: "arrow", x1: 0, y1: 0, x2: 40, y2: 0, variant: "curved", curvature: 12 },
      },
      view: { scale: 1, tx: 0, ty: 0 },
    },
  ],
};

describe("opening a drawing in the editor from a link", () => {
  it("ignores other fragments", async () => {
    expect(readEditTokenFromLocation("#view=abc")).toBeNull();
    expect(readEditTokenFromLocation("#edit=")).toBeNull();
    expect(await applyEditLinkFromLocation(() => {}, "#reaction=abc")).toEqual({ kind: "none" });
  });

  it("hands the drawing, with its curved arrows, to the editor", async () => {
    let opened: ProjectFile | undefined;
    const token = await encodeShareProject(project);
    const outcome = await applyEditLinkFromLocation((p) => (opened = p), `#edit=${token}`);
    expect(outcome).toEqual({ kind: "opened", title: "SN2" });
    expect(opened?.tabs[0].molecule.atoms.a.lonePairs).toBe(3);
    expect(Object.values(opened!.tabs[0].annotations)[0]).toMatchObject({ kind: "arrow", variant: "curved" });
  });

  it("opens nothing for a damaged link", async () => {
    let calls = 0;
    expect(await applyEditLinkFromLocation(() => calls++, "#edit=u.bm90IGpzb24")).toEqual({ kind: "invalid" });
    expect(await applyEditLinkFromLocation(() => calls++, "#edit=nonsense")).toEqual({ kind: "invalid" });
    expect(calls).toBe(0);
  });
});
