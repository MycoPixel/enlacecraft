import { describe, expect, test } from "vitest";
import { importSmiles } from "../io/smilesImport";
import {
  analyzeAcidBase,
  evaluateAcidBase,
  protonatedFraction,
  protonationStateAt,
  type AcidBaseAnalysis,
} from "./acidBase";
import type { Molecule } from "../types/chemistry";

const molecule = (smiles: string) => importSmiles(smiles).molecule;

function okAnalysis(mol: Molecule): Extract<AcidBaseAnalysis, { status: "ok" }> {
  const analysis = analyzeAcidBase(mol);
  if (analysis.status !== "ok") throw new Error(`analysis was ${analysis.status}`);
  return analysis;
}

const analysisOf = (smiles: string) => okAnalysis(molecule(smiles));

function stateAt(smiles: string, pH: number) {
  return evaluateAcidBase(analysisOf(smiles), pH);
}

describe("protonatedFraction", () => {
  test("is 0.5 at the pKa and follows the Henderson–Hasselbalch curve", () => {
    expect(protonatedFraction(4.5, 4.5)).toBeCloseTo(0.5, 6);
    expect(protonatedFraction(2.5, 4.5)).toBeCloseTo(0.99, 2);
    expect(protonatedFraction(6.5, 4.5)).toBeCloseTo(0.01, 2);
  });

  test("does not overflow far from the pKa", () => {
    expect(protonatedFraction(-100, 4.5)).toBe(1);
    expect(protonatedFraction(100, 4.5)).toBe(0);
  });
});

describe("analyzeAcidBase", () => {
  test("returns empty for an empty drawing", () => {
    const empty = { atoms: {}, bonds: {}, hapticBonds: {} } as unknown as Molecule;
    expect(analyzeAcidBase(empty)).toEqual({ status: "empty" });
  });

  test("recognises a carboxylic acid", () => {
    const analysis = analysisOf("CC(=O)O");
    expect(analysis.sites).toHaveLength(1);
    expect(analysis.sites[0]).toMatchObject({
      kind: "carboxylicAcid",
      type: "acid",
      pKa: 4.5,
    });
  });

  test("lowers the carboxyl pKa for benzoic and α-amino acids", () => {
    expect(analysisOf("O=C(O)c1ccccc1").sites[0].pKa).toBe(4.2);
    expect(analysisOf("NCC(=O)O").sites.find((s) => s.kind === "carboxylicAcid")?.pKa).toBe(2.3);
  });

  test("recognises phenol, alcohol, thiol and thiophenol", () => {
    expect(analysisOf("Oc1ccccc1").sites[0]).toMatchObject({ kind: "phenol", pKa: 10 });
    expect(analysisOf("CCO").sites[0]).toMatchObject({ kind: "alcohol", pKa: 16 });
    expect(analysisOf("CCS").sites[0]).toMatchObject({ kind: "thiol", pKa: 10.5 });
    expect(analysisOf("Sc1ccccc1").sites[0]).toMatchObject({ kind: "thiophenol", pKa: 6.5 });
  });

  test("recognises aliphatic and aromatic amines", () => {
    expect(analysisOf("CN").sites[0]).toMatchObject({ kind: "amine", type: "base", pKa: 9.8 });
    expect(analysisOf("Nc1ccccc1").sites[0]).toMatchObject({ kind: "aniline", type: "base", pKa: 4.6 });
    expect(analysisOf("C[NH3+]").sites[0]).toMatchObject({ kind: "amine", type: "base" });
  });

  test("treats amidines and guanidines as one conjugated base, not several amines", () => {
    expect(analysisOf("CC(=N)N").sites).toHaveLength(1);
    expect(analysisOf("CC(=N)N").sites[0]).toMatchObject({
      kind: "amidine",
      type: "base",
      pKa: 12.4,
    });

    expect(analysisOf("NC(=N)N").sites).toHaveLength(1);
    expect(analysisOf("NC(=N)N").sites[0]).toMatchObject({
      kind: "guanidine",
      type: "base",
      pKa: 13.6,
    });

    // N-alkylguanidines (arginine's side chain) are slightly less basic
    // than the parent, and benzamidine less basic than an aliphatic amidine.
    expect(analysisOf("CNC(=N)N").sites[0]).toMatchObject({ kind: "guanidine", pKa: 12.5 });
    expect(analysisOf("c1ccccc1C(=N)N").sites[0]).toMatchObject({ kind: "amidine", pKa: 11.6 });
  });

  test("recognises an already-protonated guanidinium as one site", () => {
    const analysis = analysisOf("[NH2+]=C(N)N");
    expect(analysis.sites).toHaveLength(1);
    expect(analysis.sites[0]).toMatchObject({ kind: "guanidine", type: "base" });
  });

  test("counts arginine's side chain as one guanidine site plus its alpha-amine", () => {
    const analysis = analysisOf("NC(CCCNC(=N)N)C(=O)O");
    expect(analysis.sites).toHaveLength(3);
    expect(analysis.sites.filter((s) => s.type === "base")).toHaveLength(2);
    expect(analysis.sites.find((s) => s.kind === "guanidine")).toMatchObject({
      type: "base",
      pKa: 12.5,
      defaultPKa: 12.5,
    });
  });

  test("uses a per-atom pKa override while keeping the typical value", () => {
    const mol = molecule("CN");
    const amine = okAnalysis(mol).sites[0];
    const overridden: Molecule = {
      ...mol,
      atoms: {
        ...mol.atoms,
        [amine.atomId]: { ...mol.atoms[amine.atomId], acidBasePKa: 6.5 },
      },
    };
    const site = okAnalysis(overridden).sites[0];
    expect(site.pKa).toBe(6.5);
    expect(site.defaultPKa).toBe(9.8);
  });

  test("recognises pyridine-like nitrogens and skips pyrrole-like ones", () => {
    expect(analysisOf("n1ccccc1").sites[0]).toMatchObject({ kind: "pyridine", pKa: 5.2 });
    expect(analysisOf("c1ncc[nH]1").sites[0]).toMatchObject({ kind: "imidazole", pKa: 6.0 });
    expect(analysisOf("c1cc[nH]n1").sites[0]).toMatchObject({ kind: "pyrazole", pKa: 2.5 });
    expect(analysisOf("c1cc[nH]c1").sites).toHaveLength(0);
  });

  test("recognises diazines and triazines", () => {
    const pyrimidine = analysisOf("n1ccncc1");
    expect(pyrimidine.sites).toHaveLength(2);
    expect(pyrimidine.sites.every((s) => s.kind === "diazine" && s.pKa === 1.5)).toBe(true);
    expect(analysisOf("n1cncnc1").sites.every((s) => s.kind === "triazine")).toBe(true);
  });

  test("does not treat an amide nitrogen as a base", () => {
    expect(analysisOf("CC(=O)N").sites).toHaveLength(0);
  });

  test("treats a quaternary ammonium as a fixed charge, not a site", () => {
    const analysis = analysisOf("C[N+](C)(C)C");
    expect(analysis.sites).toHaveLength(0);
    expect(analysis.fixedCharge).toBe(1);
  });

  test("recognises phosphate and sulfuric acid as polyprotic acids", () => {
    const phosphate = analysisOf("OP(=O)(O)O");
    expect(phosphate.sites).toHaveLength(3);
    expect(phosphate.sites.map((s) => s.pKa)).toEqual([2.15, 7.2, 12.35]);
    expect(phosphate.sites.every((s) => s.kind === "phosphate")).toBe(true);

    const sulfuric = analysisOf("OS(=O)(=O)O");
    expect(sulfuric.sites.map((s) => s.pKa)).toEqual([-3, 1.99]);
    expect(sulfuric.sites.every((s) => s.kind === "sulfuricAcid")).toBe(true);

    expect(analysisOf("CS(=O)(=O)O").sites[0]).toMatchObject({ kind: "sulfonicAcid", pKa: -1 });
  });

  test("keeps sodium as a fixed counter-charge", () => {
    const analysis = analysisOf("CC(=O)[O-].[Na+]");
    expect(analysis.fixedCharge).toBe(1);
    expect(analysis.sites).toHaveLength(1);
  });

  test("does not treat N-alkylpyridinium as ionizable", () => {
    const analysis = analysisOf("C[n+]1ccccc1");
    expect(analysis.sites).toHaveLength(0);
    expect(analysis.fixedCharge).toBe(1);
  });
});

describe("evaluateAcidBase", () => {
  test("acetic acid is essentially fully deprotonated at pH 7", () => {
    const state = stateAt("CC(=O)O", 7);
    expect(state.sites[0].fractionDeprotonated).toBeGreaterThan(0.99);
    expect(state.netCharge).toBeCloseTo(-1, 2);
  });

  test("glycine is close to its zwitterion at pH 7", () => {
    const state = stateAt("NCC(=O)O", 7);
    expect(state.netCharge).toBeCloseTo(0, 1);
    expect(state.sites.map((s) => s.type).sort()).toEqual(["acid", "base"]);
  });

  test("methylamine is protonated at acidic pH and neutral at basic pH", () => {
    expect(stateAt("CN", 2).netCharge).toBeCloseTo(1, 2);
    expect(stateAt("CN", 14).netCharge).toBeLessThan(0.001);
  });

  test("arginine is about +1 at blood pH and +2 at acidic pH", () => {
    expect(stateAt("NC(CCCNC(=N)N)C(=O)O", 7.4).netCharge).toBeCloseTo(1, 1);
    expect(stateAt("NC(CCCNC(=N)N)C(=O)O", 1.5).netCharge).toBeGreaterThan(1.8);
    expect(stateAt("NC(CCCNC(=N)N)C(=O)O", 12.5).netCharge).toBeLessThan(-0.4);
  });

  test("an amidine is one base, not an amine plus an unavailable imine", () => {
    const state = stateAt("CC(=N)N", 2);
    expect(state.sites).toHaveLength(1);
    expect(state.netCharge).toBeCloseTo(1, 2);
  });

  test("phosphate averages about −1.6 at blood pH", () => {
    expect(stateAt("OP(=O)(O)O", 7.4).netCharge).toBeCloseTo(-1.61, 1);
  });

  test("sodium acetate is neutral at pH 7 because of the counter-ion", () => {
    expect(stateAt("CC(=O)[O-].[Na+]", 7).netCharge).toBeCloseTo(0, 2);
  });

  test("amide and pyrrole drawings report no ionizable sites", () => {
    expect(stateAt("CC(=O)N", 7).sites).toHaveLength(0);
    expect(stateAt("c1cc[nH]c1", 7).sites).toHaveLength(0);
  });
});

describe("protonationStateAt", () => {
  test("switches glycine between cation, zwitterion and anion", () => {
    const mol = molecule("NCC(=O)O");
    const analysis = okAnalysis(mol);
    const cases = [
      { pH: 1.5, amine: 1, acid: 0 },
      { pH: 7.4, amine: 1, acid: -1 },
      { pH: 12, amine: 0, acid: -1 },
    ] as const;

    for (const { pH, amine, acid } of cases) {
      const state = evaluateAcidBase(analysis, pH);
      const preview = protonationStateAt(mol, state);
      const amineSite = state.sites.find((site) => site.type === "base");
      const acidSite = state.sites.find((site) => site.type === "acid");
      expect(amineSite).toBeDefined();
      expect(acidSite).toBeDefined();
      expect(preview.atoms[amineSite!.atomId].charge).toBe(amine);
      expect(preview.atoms[acidSite!.atomId].charge).toBe(acid);
    }

    // The drawing itself must not be rewritten by a preview.
    expect(mol.atoms[analysis.sites.find((site) => site.type === "base")!.atomId].charge).toBe(0);
    expect(mol.atoms[analysis.sites.find((site) => site.type === "acid")!.atomId].charge).toBe(0);
  });

  test("protonates only one nitrogen of arginine's guanidine side chain", () => {
    const mol = molecule("NC(CCCNC(=N)N)C(=O)O");
    const preview = protonationStateAt(mol, evaluateAcidBase(okAnalysis(mol), 7.4));
    const positiveNitrogens = Object.values(preview.atoms).filter(
      (atom) => atom.element === "N" && atom.charge === 1,
    );
    // alpha-ammonium + guanidinium; the two other guanidine nitrogens stay
    // neutral instead of being protonated as independent amines.
    expect(positiveNitrogens).toHaveLength(2);
    expect(preview.atoms[okAnalysis(mol).sites.find((s) => s.kind === "guanidine")!.atomId].charge).toBe(1);

    const acidic = protonationStateAt(mol, evaluateAcidBase(okAnalysis(mol), 1.5));
    expect(
      Object.values(acidic.atoms).filter((atom) => atom.element === "N" && atom.charge === 1),
    ).toHaveLength(2);
    expect(acidic.atoms[okAnalysis(mol).sites.find((s) => s.kind === "carboxylicAcid")!.atomId].charge).toBe(0);

    const basic = protonationStateAt(mol, evaluateAcidBase(okAnalysis(mol), 13));
    expect(
      Object.values(basic.atoms).filter((atom) => atom.element === "N" && atom.charge > 0),
    ).toHaveLength(0);
    expect(basic.atoms[okAnalysis(mol).sites.find((s) => s.kind === "carboxylicAcid")!.atomId].charge).toBe(-1);
  });

  test("can force all sites into the protonated or deprotonated form", () => {
    const mol = molecule("NCC(=O)O");
    const state = evaluateAcidBase(okAnalysis(mol), 7.4);
    const amineId = state.sites.find((site) => site.type === "base")!.atomId;
    const acidId = state.sites.find((site) => site.type === "acid")!.atomId;

    const protonated = protonationStateAt(mol, state, "protonated");
    expect(protonated.atoms[amineId].charge).toBe(1);
    expect(protonated.atoms[acidId].charge).toBe(0);

    const deprotonated = protonationStateAt(mol, state, "deprotonated");
    expect(deprotonated.atoms[amineId].charge).toBe(0);
    expect(deprotonated.atoms[acidId].charge).toBe(-1);

    // The caller's drawing and the pH-dependent default stay untouched.
    expect(mol.atoms[amineId].charge).toBe(0);
    expect(mol.atoms[acidId].charge).toBe(0);
    const dominant = protonationStateAt(mol, state);
    expect(dominant.atoms[amineId].charge).toBe(1);
    expect(dominant.atoms[acidId].charge).toBe(-1);
  });

  test("removes an explicitly drawn proton when deprotonating", () => {
    const mol = molecule("CC(=O)O");
    const analysis = okAnalysis(mol);
    const site = analysis.sites.find((s) => s.kind === "carboxylicAcid")!;
    const oxygen = mol.atoms[site.atomId];
    const withExplicitH: Molecule = {
      ...mol,
      atoms: {
        ...mol.atoms,
        htest: { id: "htest", x: oxygen.x + 12, y: oxygen.y, element: "H", charge: 0 },
      },
      bonds: {
        ...mol.bonds,
        btest: { id: "btest", a1: site.atomId, a2: "htest", order: 1, stereo: "none", doubleSide: "auto" },
      },
    };

    const preview = protonationStateAt(
      withExplicitH,
      evaluateAcidBase(okAnalysis(withExplicitH), 7),
    );
    expect(preview.atoms.htest).toBeUndefined();
    expect(preview.bonds.btest).toBeUndefined();
    expect(preview.atoms[site.atomId].charge).toBe(-1);
  });

  test("leaves fixed charges such as counter-ions alone", () => {
    const mol = molecule("CC(=O)[O-].[Na+]");
    const preview = protonationStateAt(mol, evaluateAcidBase(okAnalysis(mol), 7));
    const sodium = Object.values(preview.atoms).find((atom) => atom.element === "Na");
    expect(sodium?.charge).toBe(1);
  });
});
