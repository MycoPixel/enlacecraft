// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { exportCdxmlDocument, importCdxmlDocument } from "./cdxml";
import { emptyMolecule } from "../model/molecule";
import type { ArrowAnnotation } from "../types/chemistry";

const base = { id: "a", kind: "arrow" as const, x1: 0, y1: 0, x2: 100, y2: 40, curvature: 60 };
const write = (arrow: ArrowAnnotation) => exportCdxmlDocument(emptyMolecule(), [arrow], "m");
const read = (xml: string) => importCdxmlDocument(xml).annotations as ArrowAnnotation[];

function expectSameEnds(back: ArrowAnnotation, arrow: ArrowAnnotation, digits = 2) {
  for (const key of ["x1", "y1", "x2", "y2", "curvature"] as const) expect(back[key]).toBeCloseTo(arrow[key]!, digits);
}

describe("curved arrows through CDXML", () => {
  const cases: [string, Partial<ArrowAnnotation> & Pick<ArrowAnnotation, "variant">][] = [
    ["parabola", { variant: "curved", barb: "full" }],
    ["the other side", { variant: "curvedReverse", barb: "full" }],
    ["arc", { variant: "curved", arc: true, barb: "full", headSize: "small" }],
    ["fishhook", { variant: "curvedReverse", barb: "single" }],
    ["styled", { variant: "curved", barb: "full", tailStyle: "full", headStyle: "open", shaftStyle: "dashed", headSize: "large" }],
  ];
  test.each(cases)("%s comes back as it was saved", (_name, look) => {
    const arrow: ArrowAnnotation = { ...base, ...look };
    const [back, ...rest] = read(write(arrow));
    expect(rest).toHaveLength(0);
    expectSameEnds(back, arrow);
    expect({ ...back, id: "a", x1: 0, y1: 0, x2: 100, y2: 40, curvature: 60 }).toEqual(arrow);
  });

  test("the standard geometry puts the head at the arrow's head", () => {
    const xml = write({ ...base, variant: "curved" });
    const at = (name: string) => xml.match(new RegExp(`${name}="([\\d.-]+) `))![1];
    expect(Number(at("Head3D"))).toBeGreaterThan(Number(at("Tail3D")));
  });

  test.each([
    ["curved", 0, 100],
    ["curvedReverse", 0, 100],
    ["curved", 100, 0],
    ["curvedReverse", 100, 0],
  ] as const)("a reader without the private attribute still gets %s from %d to %d", (variant, x1, x2) => {
    const xml = write({ ...base, variant, x1, x2, y2: 0 }).replace(/ EnlaceCraftCurve="[^"]*"/, "");
    const [back] = read(xml);
    expect(back.variant).toBe(variant);
    expect(back.x1).toBeCloseTo(x1, 2);
    expect(back.x2).toBeCloseTo(x2, 2);
  });

  test("a file saved by 1.21 is read the right way round, side and height included", () => {
    // Verbatim from the previous exporter, for a curvedReverse fishhook
    // from (0,0) to (100,40) with curvature 60: head and tail swapped.
    const [back] = read(`<?xml version="1.0" encoding="UTF-8" ?>
<CDXML CreationProgram="EnlaceCraft" BondLength="30">
<page><arrow id="2" Head3D="0.0000 0.0000 0" Tail3D="71.4286 28.5714 0" AngularSize="210.6" ArrowheadHead="Half" ArrowheadTail="None" ArrowheadType="Solid" HeadSize="1000"/></page>
</CDXML>`);
    expect(back).toMatchObject({ variant: "curvedReverse", barb: "single", headStyle: "half", headSize: "small" });
    // AngularSize was written to one decimal, so only that close.
    expectSameEnds(back, { ...base, variant: "curvedReverse" }, 1);
  });

  test("another program's arrow with no bounding box is not flipped", () => {
    const [back] = read(`<CDXML CreationProgram="ChemDraw"><page><arrow id="2" Head3D="84 20 0" Tail3D="0 20 0" AngularSize="90" ArrowheadHead="Full"/></page></CDXML>`);
    expect(back.x2).toBeGreaterThan(back.x1);
  });

  test("a damaged private attribute falls back to the standard geometry", () => {
    for (const bad of ["not json", "[1]", "{&quot;bow&quot;:&quot;x&quot;}", "{&quot;bow&quot;:1,&quot;variant&quot;:&quot;forward&quot;}"]) {
      const xml = write({ ...base, variant: "curved", y2: 0 }).replace(/EnlaceCraftCurve="[^"]*"/, `EnlaceCraftCurve="${bad}"`);
      const [back] = read(xml);
      expect(back.variant).toBe("curved");
      expect(back.x2).toBeGreaterThan(back.x1);
    }
  });
});
