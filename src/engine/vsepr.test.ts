import { describe, expect, test } from "vitest";
import { importSmiles } from "../io/smilesImport";
import { analyzeVsepr, bondPolarityFor, valenceElectrons } from "./vsepr";
import type { Element, Molecule } from "../types/chemistry";

const molecule = (smiles: string) => importSmiles(smiles).molecule;

function centerOf(mol: Molecule, element: Element) {
  const analysis = analyzeVsepr(mol);
  if (analysis.status !== "ok") throw new Error(`analysis was ${analysis.status}`);
  const id = Object.keys(mol.atoms).find((atomId) => mol.atoms[atomId].element === element);
  if (!id) throw new Error(`no ${element} atom`);
  const center = analysis.centers.find((c) => c.atomId === id);
  if (!center) throw new Error(`no VSEPR center for ${element}`);
  return center;
}

describe("valenceElectrons", () => {
  test("reads main-group valence electrons from the periodic table", () => {
    expect(valenceElectrons("H")).toBe(1);
    expect(valenceElectrons("C")).toBe(4);
    expect(valenceElectrons("N")).toBe(5);
    expect(valenceElectrons("O")).toBe(6);
    expect(valenceElectrons("F")).toBe(7);
    expect(valenceElectrons("Ne")).toBe(8);
    expect(valenceElectrons("S")).toBe(6);
    expect(valenceElectrons("Xe")).toBe(8);
  });

  test("refuses transition metals and f-block elements", () => {
    expect(valenceElectrons("Fe")).toBeNull();
    expect(valenceElectrons("U")).toBeNull();
  });
});

describe("bondPolarityFor", () => {
  test("uses the usual 0.4 / 1.7 cutoffs", () => {
    expect(bondPolarityFor(0)).toBe("nonpolar");
    expect(bondPolarityFor(0.39)).toBe("nonpolar");
    expect(bondPolarityFor(0.4)).toBe("polar");
    expect(bondPolarityFor(1.69)).toBe("polar");
    expect(bondPolarityFor(1.7)).toBe("ionic");
  });
});

describe("analyzeVsepr", () => {
  test("reports nothing to analyse for an empty drawing", () => {
    const empty = { atoms: {}, bonds: {}, hapticBonds: {} } as unknown as Molecule;
    expect(analyzeVsepr(empty)).toEqual({ status: "empty" });
  });

  test("water is bent, sp³, AX2E2 and polar", () => {
    const water = centerOf(molecule("O"), "O");
    expect(water.stericNumber).toBe(4);
    expect(water.lonePairs).toBe(2);
    expect(water.bondingDomains).toBe(2);
    expect(water.implicitHydrogens).toBe(2);
    expect(water.electronGeometry).toBe("tetrahedral");
    expect(water.molecularGeometry).toBe("bent");
    expect(water.hybridization).toBe("sp³");
    expect(water.idealAngle).toBe("104.5°");
    expect(water.notation).toBe("AX2E2");
    expect(water.dipole).toBe("polar");
  });

  test("methane is tetrahedral and nonpolar", () => {
    const methane = centerOf(molecule("C"), "C");
    expect(methane.stericNumber).toBe(4);
    expect(methane.lonePairs).toBe(0);
    expect(methane.molecularGeometry).toBe("tetrahedral");
    expect(methane.idealAngle).toBe("109.5°");
    expect(methane.notation).toBe("AX4");
    expect(methane.dipole).toBe("nonpolar");
  });

  test("ammonia is trigonal pyramidal and polar", () => {
    const ammonia = centerOf(molecule("N"), "N");
    expect(ammonia.lonePairs).toBe(1);
    expect(ammonia.molecularGeometry).toBe("trigonalPyramidal");
    expect(ammonia.idealAngle).toBe("107°");
    expect(ammonia.notation).toBe("AX3E");
    expect(ammonia.dipole).toBe("polar");
  });

  test("carbon dioxide is linear and nonpolar", () => {
    const co2 = centerOf(molecule("O=C=O"), "C");
    expect(co2.stericNumber).toBe(2);
    expect(co2.lonePairs).toBe(0);
    expect(co2.molecularGeometry).toBe("linear");
    expect(co2.hybridization).toBe("sp");
    expect(co2.dipole).toBe("nonpolar");
  });

  test("boron trifluoride is trigonal planar and nonpolar", () => {
    const bf3 = centerOf(molecule("FB(F)F"), "B");
    expect(bf3.stericNumber).toBe(3);
    expect(bf3.molecularGeometry).toBe("trigonalPlanar");
    expect(bf3.hybridization).toBe("sp²");
    expect(bf3.dipole).toBe("nonpolar");
  });

  test("phosphorus pentachloride is trigonal bipyramidal", () => {
    const pcl5 = centerOf(molecule("ClP(Cl)(Cl)(Cl)Cl"), "P");
    expect(pcl5.stericNumber).toBe(5);
    expect(pcl5.lonePairs).toBe(0);
    expect(pcl5.molecularGeometry).toBe("trigonalBipyramidal");
    expect(pcl5.hybridization).toBe("sp³d");
    expect(pcl5.dipole).toBe("nonpolar");
  });

  test("sulfur tetrafluoride is a seesaw and polar", () => {
    const sf4 = centerOf(molecule("FS(F)(F)F"), "S");
    expect(sf4.stericNumber).toBe(5);
    expect(sf4.lonePairs).toBe(1);
    expect(sf4.molecularGeometry).toBe("seesaw");
    expect(sf4.dipole).toBe("polar");
  });

  test("sulfur hexafluoride is octahedral and nonpolar", () => {
    const sf6 = centerOf(molecule("FS(F)(F)(F)(F)F"), "S");
    expect(sf6.stericNumber).toBe(6);
    expect(sf6.lonePairs).toBe(0);
    expect(sf6.molecularGeometry).toBe("octahedral");
    expect(sf6.hybridization).toBe("sp³d²");
    expect(sf6.dipole).toBe("nonpolar");
  });

  test("charged ammonium still counts four bonding domains", () => {
    const ammonium = centerOf(molecule("[NH4+]"), "N");
    expect(ammonium.stericNumber).toBe(4);
    expect(ammonium.lonePairs).toBe(0);
    expect(ammonium.molecularGeometry).toBe("tetrahedral");
    expect(ammonium.dipole).toBe("nonpolar");
  });

  test("a formal charge changes the lone-pair count (hydroxide)", () => {
    const hydroxide = centerOf(molecule("[OH-]"), "O");
    expect(hydroxide.lonePairs).toBe(3);
    expect(hydroxide.bondingDomains).toBe(1);
    expect(hydroxide.molecularGeometry).toBe("linear");
    expect(hydroxide.dipole).toBe("polar");
  });

  test("classifies explicit bonds by electronegativity difference", () => {
    const chloromethane = centerOf(molecule("CCl"), "C");
    const ccl = chloromethane.bonds.find((b) => b.element === "Cl");
    expect(ccl?.delta).toBeCloseTo(0.61, 2);
    expect(ccl?.polarity).toBe("polar");
    expect(chloromethane.dipole).toBe("polar");
  });

  test("measures the angles actually drawn between explicit bonds", () => {
    const benzene = molecule("c1ccccc1");
    const analysis = analyzeVsepr(benzene);
    expect(analysis.status).toBe("ok");
    if (analysis.status !== "ok") return;
    const center = analysis.centers.find((c) => c.bonds.length >= 2);
    expect(center?.drawnAngles).not.toBeNull();
    expect(center!.drawnAngles!.count).toBeGreaterThan(0);
    expect(center!.drawnAngles!.min).toBeGreaterThan(100);
    expect(center!.drawnAngles!.max).toBeLessThan(140);
  });

  test("homonuclear diatomic molecules are nonpolar despite lone pairs", () => {
    expect(centerOf(molecule("O=O"), "O").dipole).toBe("nonpolar");
    expect(centerOf(molecule("N#N"), "N").dipole).toBe("nonpolar");
    expect(centerOf(molecule("FF"), "F").dipole).toBe("nonpolar");
  });

  test("heteronuclear diatomic molecules are polar", () => {
    expect(centerOf(molecule("Cl"), "Cl").dipole).toBe("polar");
  });

  test("a structure with only metals has nothing to analyse", () => {
    expect(analyzeVsepr(molecule("[Na+]"))).toEqual({
      status: "unavailable",
      reason: "no-main-group-atoms",
    });
  });
});
