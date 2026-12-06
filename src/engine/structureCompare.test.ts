import { describe, expect, test } from "vitest";
import { importSmiles } from "../io/smilesImport";
import {
  compareStructures,
  computeStructureIdentity,
  formulaDifference,
} from "./structureCompare";

const molecule = (smiles: string) => importSmiles(smiles).molecule;

describe("computeStructureIdentity", () => {
  test("gives the same identity to the same structure written in a different order", () => {
    const a = computeStructureIdentity(molecule("CCO"));
    const b = computeStructureIdentity(molecule("OCC"));
    expect(a.status).toBe("ok");
    expect(b.status).toBe("ok");
    if (a.status !== "ok" || b.status !== "ok") return;
    expect(a.identity.constitution).toBe(b.identity.constitution);
    expect(a.identity.stereo).toBe(b.identity.stereo);
    expect(a.identity.formula).toBe("C2H6O");
  });

  test("reports an empty structure instead of canonicalizing nothing", () => {
    const empty = { atoms: {}, bonds: {}, hapticBonds: {} } as unknown as Parameters<typeof computeStructureIdentity>[0];
    expect(computeStructureIdentity(empty)).toEqual({ status: "unavailable", reason: "empty" });
  });
});

describe("compareStructures", () => {
  test("accepts an identical drawing", () => {
    const result = compareStructures(molecule("CC(=O)O"), molecule("OC(C)=O"));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.level).toBe("identical");
    expect(result.formulaDiff).toEqual([]);
  });

  test("distinguishes constitutional isomers that share a formula", () => {
    const result = compareStructures(molecule("CCO"), molecule("COC"));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.level).toBe("constitution-differs");
  });

  test("reports a formula difference with element counts", () => {
    const result = compareStructures(molecule("CCO"), molecule("CC"));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.level).toBe("formula-differs");
    expect(result.formulaDiff).toEqual([{ element: "O", drawn: 1, target: 0 }]);
  });

  test("flags a stereo difference when stereochemistry is required", () => {
    const result = compareStructures(molecule("C[C@H](O)Cl"), molecule("C[C@@H](O)Cl"));
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.level).toBe("stereo-differs");
  });

  test("accepts enantiomers when stereochemistry is not required", () => {
    const result = compareStructures(molecule("C[C@H](O)Cl"), molecule("C[C@@H](O)Cl"), {
      requireStereo: false,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.level).toBe("identical");
  });

  test("names the side that could not be compared", () => {
    const empty = { atoms: {}, bonds: {}, hapticBonds: {} } as unknown as Parameters<typeof compareStructures>[0];
    const result = compareStructures(empty, molecule("CCO"));
    expect(result).toEqual({ status: "unavailable", reason: "empty", side: "drawn" });
  });
});

describe("formulaDifference", () => {
  test("orders carbon, hydrogen, then the rest alphabetically", () => {
    expect(formulaDifference("C2H6O", "C2H4N")).toEqual([
      { element: "H", drawn: 6, target: 4 },
      { element: "N", drawn: 0, target: 1 },
      { element: "O", drawn: 1, target: 0 },
    ]);
  });

  test("is empty for equal formulas", () => {
    expect(formulaDifference("C6H6", "C6H6")).toEqual([]);
  });
});
