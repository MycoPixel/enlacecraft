// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { exportCdxmlDocument, importCdxmlDocument } from "./cdxml";
import { stripEmbeddedDrawing } from "./cdxmlDrawing";
import { embedCdxmlInSvg, extractCdxmlFromSvg } from "./svgMetadata";
import { emptyMolecule } from "../model/molecule";
import { nextId } from "../model/id";
import type { Annotation, Atom, Molecule } from "../types/chemistry";

const atom = (id: string, x: number, extra: Partial<Atom> = {}): Atom => ({ id, x, y: 0, element: "C", charge: 0, ...extra });

/** Everything the standard CDXML elements used to lose. */
const molecule: Molecule = {
  ...emptyMolecule(),
  atoms: {
    "901": atom("901", 0, {
      element: "O",
      charge: -1,
      chargeOffsetX: 4,
      chargeOffsetY: -9,
      lonePairs: 3,
      lonePairOffsets: [{ x: 7.5, y: 12 }, null, { x: -14, y: 0 }],
    }),
    "902": atom("902", 70, { radical: true, radicalOffsetX: 6, radicalOffsetY: 1 }),
    "903": atom("903", 140, { group: "B", ignoreValence: true }),
  },
  bonds: {
    "904": { id: "904", a1: "901", a2: "902", order: 1, stereo: "boldHash", doubleSide: "auto" },
    "905": { id: "905", a1: "902", a2: "903", order: 1, stereo: "dashed", doubleSide: "auto", highlightColor: "#ff0000" },
  },
};
const annotations: Annotation[] = [
  { id: "906", kind: "arrow", x1: 0, y1: 40, x2: 90, y2: 40, variant: "tailed" },
  { id: "907", kind: "arrow", x1: 0, y1: 80, x2: 90, y2: 80, variant: "curved", curvature: 50, arc: true, barb: "single" },
  { id: "908", kind: "text", x: 5, y: 120, width: 80, height: 16, html: "δ<sup>−</sup>", fontSize: 13 },
];

const write = () => exportCdxmlDocument(molecule, annotations, "m");

describe("the drawing carried inside exported CDXML", () => {
  test("a saved file reopens exactly, at the same size", () => {
    const back = importCdxmlDocument(write());
    expect(back.molecule.atoms).toEqual(molecule.atoms);
    expect(back.molecule.bonds).toEqual(molecule.bonds);
    expect(back.annotations).toEqual(annotations);
  });

  test("so does one saved inside an SVG, or with Windows line endings", () => {
    const fromSvg = extractCdxmlFromSvg(embedCdxmlInSvg('<svg xmlns="http://www.w3.org/2000/svg"></svg>', write()))!;
    for (const xml of [fromSvg, write().replace(/\n/g, "\r\n")]) {
      expect(importCdxmlDocument(xml).molecule.atoms).toEqual(molecule.atoms);
    }
  });

  test("new ids start after the restored ones", () => {
    importCdxmlDocument(write());
    expect(Number(nextId())).toBeGreaterThan(908);
  });

  test("a file changed elsewhere is read from its standard elements", () => {
    const edited = write().replace('Element="8"', 'Element="16"');
    const back = importCdxmlDocument(edited);
    expect(Object.values(back.molecule.atoms).map((a) => a.element)).toContain("S");
  });

  test("damaged data is ignored", () => {
    for (const bad of ["not json", "{}", "{&quot;molecule&quot;:1,&quot;annotations&quot;:[]}"]) {
      const xml = write().replace(/EnlaceCraftDrawing="[^"]*"/, `EnlaceCraftDrawing="${bad}"`);
      expect(Object.keys(importCdxmlDocument(xml).molecule.atoms)).toHaveLength(3);
    }
  });

  test("without the copy, our own file still comes back at its size", () => {
    const back = importCdxmlDocument(stripEmbeddedDrawing(write()));
    const xs = Object.values(back.molecule.atoms).map((a) => a.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(140, 2);
  });
});
