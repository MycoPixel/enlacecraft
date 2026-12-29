import { beforeEach, describe, expect, test } from "vitest";
import { useMoleculeStore } from "./useMoleculeStore";
import { newRepairReport, sanitizeAnnotation } from "../io/validate";
import { exportCdxmlDocument } from "../io/cdxml";
import { emptyMolecule } from "../model/molecule";
import type { ArrowAnnotation } from "../types/chemistry";

const store = () => useMoleculeStore.getState();
const arrow = (id: string) => store().annotations[id] as ArrowAnnotation;
const draw = (variant: ArrowAnnotation["variant"], arc?: boolean) =>
  store().addArrowAnnotation({ x: 0, y: 0 }, { x: 100, y: 0 }, variant, "full", "medium", false, undefined, undefined, undefined, arc);

describe("arc-shaped curved arrows", () => {
  beforeEach(() => useMoleculeStore.setState({ annotations: {}, arrowArc: false, arrowVariant: "forward" }));

  test("only curved arrows are drawn as arcs", () => {
    expect(arrow(draw("curved", true)).arc).toBe(true);
    expect(arrow(draw("curved", false)).arc).toBeUndefined();
    expect(arrow(draw("forward", true)).arc).toBeUndefined();
  });

  test("a new arc is taller than the parabola, most of all when short", () => {
    const ratio = (length: number, arc: boolean) => {
      const id = store().addArrowAnnotation({ x: 0, y: 0 }, { x: length, y: 0 }, "curved", "full", "medium", false, undefined, undefined, undefined, arc);
      return arrow(id).curvature! / length;
    };
    expect(ratio(30, false)).toBeCloseTo(0.22);
    expect(ratio(30, true)).toBeCloseTo(1);
    expect(ratio(130, true)).toBeCloseTo(0.6);
  });

  test("switching shape moves an untouched height and keeps a hand-set one", () => {
    const id = draw("curved");
    store().setArrowArcOf(id, true);
    expect(arrow(id).curvature).toBeCloseTo(60);
    store().setArrowArcOf(id, false);
    expect(arrow(id).curvature).toBeCloseTo(22);
    store().updateArrowCurvatureTransient(id, 45);
    store().setArrowArcOf(id, true);
    expect(arrow(id).curvature).toBe(45);
  });

  test("choosing a shape arms the curved arrow, keeping the side already chosen", () => {
    store().setArrowArc(true);
    expect(store().arrowVariant).toBe("curved");
    store().setArrowVariant("curvedReverse");
    store().setArrowArc(false);
    expect(store().arrowVariant).toBe("curvedReverse");
  });

  test("a placed arrow can be switched both ways, undoably", () => {
    const id = draw("curvedReverse");
    store().setArrowArcOf(id, true);
    expect(arrow(id)).toMatchObject({ variant: "curvedReverse", arc: true });
    store().undo();
    expect(arrow(id).arc).toBeUndefined();
  });

  test("a straight arrow turned curved takes the chosen shape", () => {
    const id = draw("forward");
    store().setArrowArc(true);
    store().setArrowVariantOf(id, "curved");
    expect(arrow(id).arc).toBe(true);
  });

  test("the flag survives sanitizing and sets the CDXML sweep", () => {
    const id = draw("curved", true);
    expect(sanitizeAnnotation(arrow(id), newRepairReport())).toMatchObject({ arc: true });
    // curvature = 0.6 × length, so each end leaves at 2·atan(0.6)
    const cdxml = exportCdxmlDocument(emptyMolecule(), [arrow(id)], "m");
    expect(cdxml).toContain(`AngularSize="-${((4 * Math.atan(0.6) * 180) / Math.PI).toFixed(1)}"`);
  });
});
