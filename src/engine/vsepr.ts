import type { Bond, BondOrder, Element, Molecule } from "../types/chemistry";
import { ELECTRONEGATIVITY, PERIODIC_TABLE } from "../model/constants";
import { atomAdjacency, implicitH } from "../model/valence";

/**
 * VSEPR / bonding analysis: for every main-group atom that has at least two
 * electron domains, work out its steric number, lone pairs, electron-domain
 * geometry, molecular geometry, hybridization and bond polarity.
 *
 * Deliberately a *model* of the drawing, not a quantum calculation. It uses
 * the same implicit-hydrogen and bond-order information as the rest of the
 * app, then applies the standard VSEPR counting rules:
 *
 *   bonding domains = explicit neighbours + implicit hydrogens
 *   nonbonding e⁻    = group valence e⁻ − formal charge − Σ bond order
 *   lone pairs       = ⌊nonbonding e⁻ / 2⌋
 *   steric number    = bonding domains + lone pairs
 *
 * A double/triple bond is one domain (its π electrons do not occupy a
 * separate VSEPR direction), which is why bond *orders* are used for the
 * electron count but bond *count* is used for the domain count.
 *
 * Out of scope, and reported as "not analysable" rather than guessed at:
 * transition metals (no single group valence), abbreviated groups (no real
 * substructure), query atoms, radicals, and dative/haptic bonds (VSEPR's
 * main-group counting rules don't describe coordination compounds).
 */

export type VseprGeometry =
  | "linear"
  | "trigonalPlanar"
  | "bent"
  | "trigonalPyramidal"
  | "tetrahedral"
  | "trigonalBipyramidal"
  | "seesaw"
  | "tShaped"
  | "octahedral"
  | "squarePyramidal"
  | "squarePlanar"
  | "pentagonalBipyramidal"
  | "unknown";

export type BondPolarity = "nonpolar" | "polar" | "ionic";

export interface VseprBond {
  /** The neighbouring atom, for highlighting/selection in the UI. */
  atomId: string;
  element: Element;
  order: BondOrder;
  /** Absolute Pauling electronegativity difference (≥ 0). */
  delta: number;
  polarity: BondPolarity;
}

export interface VseprDrawnAngles {
  min: number;
  max: number;
  /** How many neighbour-pair angles this was averaged over. */
  count: number;
}

export interface VseprCenter {
  atomId: string;
  element: Element;
  charge: number;
  /** Number of σ directions occupied by bonds (explicit + implicit H). */
  bondingDomains: number;
  /** Implicit hydrogens folded into the count above. */
  implicitHydrogens: number;
  lonePairs: number;
  stericNumber: number;
  /** Standard AXₙEₘ notation, e.g. "AX3E" for ammonia. */
  notation: string;
  hybridization: string;
  electronGeometry: VseprGeometry;
  molecularGeometry: VseprGeometry;
  /** Ideal angle(s) for this geometry, e.g. "109.5°" or "90° / 120°". */
  idealAngle: string;
  /** Angles between the *drawn* explicit bonds, or null when fewer than two
   * neighbours have coordinates to measure between. */
  drawnAngles: VseprDrawnAngles | null;
  bonds: VseprBond[];
  dipole: "nonpolar" | "polar";
}

export type VseprAnalysis =
  | { status: "ok"; centers: VseprCenter[] }
  | { status: "empty" }
  | { status: "unavailable"; reason: "no-main-group-atoms" };

const ELEMENT_INFO = new Map(PERIODIC_TABLE.map((e) => [e.symbol, e]));

/**
 * Number of valence electrons for a main-group element, derived from its
 * periodic-table group. Returns null for transition metals, lanthanides and
 * actinides, where "the group valence" isn't a single number.
 */
export function valenceElectrons(element: Element): number | null {
  const info = ELEMENT_INFO.get(element);
  if (!info) return null;
  if (info.category === "transition" || info.category === "lanthanide" || info.category === "actinide") {
    return null;
  }
  if (element === "He") return 2;
  if (info.group <= 2) return info.group;
  if (info.group >= 13) return info.group - 10;
  return null;
}

function electronGeometryFor(stericNumber: number): VseprGeometry {
  switch (stericNumber) {
    case 1:
    case 2: return "linear";
    case 3: return "trigonalPlanar";
    case 4: return "tetrahedral";
    case 5: return "trigonalBipyramidal";
    case 6: return "octahedral";
    case 7: return "pentagonalBipyramidal";
    default: return "unknown";
  }
}

function molecularGeometryFor(stericNumber: number, lonePairs: number): VseprGeometry {
  switch (stericNumber) {
    case 1:
    case 2:
      return "linear";
    case 3:
      if (lonePairs === 0) return "trigonalPlanar";
      if (lonePairs === 1) return "bent";
      return "linear";
    case 4:
      if (lonePairs === 0) return "tetrahedral";
      if (lonePairs === 1) return "trigonalPyramidal";
      if (lonePairs === 2) return "bent";
      return "linear";
    case 5:
      if (lonePairs === 0) return "trigonalBipyramidal";
      if (lonePairs === 1) return "seesaw";
      if (lonePairs === 2) return "tShaped";
      return "linear";
    case 6:
      if (lonePairs === 0) return "octahedral";
      if (lonePairs === 1) return "squarePyramidal";
      if (lonePairs === 2) return "squarePlanar";
      if (lonePairs === 3) return "tShaped";
      return "linear";
    case 7:
      return lonePairs === 0 ? "pentagonalBipyramidal" : "unknown";
    default:
      return "unknown";
  }
}

function hybridizationFor(stericNumber: number): string {
  switch (stericNumber) {
    case 1:
    case 2: return "sp";
    case 3: return "sp²";
    case 4: return "sp³";
    case 5: return "sp³d";
    case 6: return "sp³d²";
    case 7: return "sp³d³";
    default: return "—";
  }
}

function idealAngleFor(stericNumber: number, lonePairs: number): string {
  switch (stericNumber) {
    case 1:
    case 2:
      return "180°";
    case 3:
      return "120°";
    case 4:
      if (lonePairs === 0) return "109.5°";
      if (lonePairs === 1) return "107°";
      return "104.5°";
    case 5:
      return lonePairs >= 2 ? "90°" : "90° / 120°";
    case 6:
      return "90°";
    case 7:
      return "72° / 90°";
    default:
      return "—";
  }
}

/** Pauling-scale classification used in general-chemistry teaching. */
export function bondPolarityFor(delta: number): BondPolarity {
  if (delta < 0.4) return "nonpolar";
  if (delta < 1.7) return "polar";
  return "ionic";
}

function formatNotation(bondingDomains: number, lonePairs: number): string {
  return `AX${bondingDomains}${lonePairs > 0 ? `E${lonePairs > 1 ? lonePairs : ""}` : ""}`;
}

/** All pair angles between the explicitly drawn bonds, in degrees. Implicit
 * hydrogens have no coordinates, so they can't contribute here. */
function measureDrawnAngles(mol: Molecule, atomId: string, bonds: Bond[]): VseprDrawnAngles | null {
  const atom = mol.atoms[atomId];
  if (!atom) return null;
  const vectors = bonds
    .map((b) => mol.atoms[b.a1 === atomId ? b.a2 : b.a1])
    .filter((other): other is NonNullable<typeof other> => Boolean(other))
    .map((other) => ({ x: other.x - atom.x, y: other.y - atom.y }))
    .filter((v) => Math.hypot(v.x, v.y) > 1e-6);

  if (vectors.length < 2) return null;

  const angles: number[] = [];
  for (let i = 0; i < vectors.length; i++) {
    for (let j = i + 1; j < vectors.length; j++) {
      const a = vectors[i];
      const b = vectors[j];
      const cos =
        (a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y));
      const degrees = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      angles.push(degrees);
    }
  }
  if (angles.length === 0) return null;
  const min = Math.round(Math.min(...angles) * 10) / 10;
  const max = Math.round(Math.max(...angles) * 10) / 10;
  return { min, max, count: angles.length };
}

function polarityOfNeighbour(mol: Molecule, atomId: string, bond: Bond): VseprBond | null {
  const otherId = bond.a1 === atomId ? bond.a2 : bond.a1;
  const other = mol.atoms[otherId];
  const atom = mol.atoms[atomId];
  if (!other || !atom) return null;
  const enA = ELECTRONEGATIVITY[atom.element];
  const enB = ELECTRONEGATIVITY[other.element];
  if (enA === undefined || enB === undefined) return null;
  const delta = Math.abs(enA - enB);
  return {
    atomId: otherId,
    element: other.element,
    order: bond.order,
    delta: Math.round(delta * 100) / 100,
    polarity: bondPolarityFor(delta),
  };
}

function dipolesCancel(
  substituents: Element[],
  lonePairs: number,
  molecularGeometry: VseprGeometry,
  bondingDomains: number,
): boolean {
  if (substituents.length === 0) return true;
  const allSame = substituents.every((el) => el === substituents[0]);
  if (!allSame) return false;
  if (lonePairs === 0) return true;
  // Symmetric lone-pair arrangements: the lone pairs point at each other (or
  // into opposite directions) and leave the bond dipoles cancelling.
  if (molecularGeometry === "squarePlanar" && bondingDomains === 4) return true;
  if (molecularGeometry === "linear" && bondingDomains >= 2) return true;
  return false;
}

export function analyzeVsepr(mol: Molecule): VseprAnalysis {
  const atomIds = Object.keys(mol.atoms);
  if (atomIds.length === 0) return { status: "empty" };

  const hapticAtomIds = new Set<string>();
  for (const haptic of Object.values(mol.hapticBonds ?? {})) {
    hapticAtomIds.add(haptic.metalAtomId);
    for (const id of haptic.ringAtomIds) hapticAtomIds.add(id);
  }

  const adjacency = atomAdjacency(mol);
  const centers: VseprCenter[] = [];

  for (const atomId of atomIds) {
    const atom = mol.atoms[atomId];
    if (!atom || atom.element === "H" || atom.group || atom.queryProps || atom.radical) continue;
    if (hapticAtomIds.has(atomId)) continue;

    const touching = adjacency.get(atomId) ?? [];
    // Coordination compounds have their own geometry rules; don't apply
    // main-group VSEPR counting to them.
    if (touching.some((b) => b.dative)) continue;

    const valence = valenceElectrons(atom.element);
    if (valence === null) continue;

    const implicitHydrogens = implicitH(mol, atomId);
    const explicitBondOrder = touching.reduce((sum, b) => sum + b.order, 0);
    const bondOrderSum = explicitBondOrder + implicitHydrogens;
    const nonbonding = Math.max(0, valence - atom.charge - bondOrderSum);
    // A radical's odd electron isn't a lone pair; the guard above skips
    // radicals, and ⌊⌋ keeps any stray odd count from inflating the domain
    // count by half a pair.
    const lonePairs = Math.min(6, Math.floor(nonbonding / 2 + 1e-9));
    const bondingDomains = touching.length + implicitHydrogens;
    const stericNumber = bondingDomains + lonePairs;

    if (stericNumber < 2) continue;

    const molecularGeometry = molecularGeometryFor(stericNumber, lonePairs);
    const bonds = touching
      .map((bond) => polarityOfNeighbour(mol, atomId, bond))
      .filter((bond): bond is VseprBond => bond !== null);

    const substituents: Element[] = [
      ...touching.map((b) => mol.atoms[b.a1 === atomId ? b.a2 : b.a1]?.element).filter(
        (el): el is Element => Boolean(el),
      ),
      ...Array.from({ length: implicitHydrogens }, () => "H" as const),
    ];

    const hasPolarBond = bonds.some((b) => b.polarity !== "nonpolar");
    const symmetric = dipolesCancel(substituents, lonePairs, molecularGeometry, bondingDomains);
    // A single explicit bond with no implicit hydrogens: O₂/N₂/F₂ are
    // nonpolar despite their lone pairs, while HCl/HF/CO are polar because
    // the bond itself is.
    const singleNonpolarBond = bondingDomains === 1 && implicitHydrogens === 0 && !hasPolarBond;
    // Identical substituents in a symmetric geometry cancel even when each
    // bond is polar (CO₂, BF₃, CCl₄). An asymmetric arrangement with lone
    // pairs is polar even when every bond is nonpolar (water, ammonia).
    const dipole: "nonpolar" | "polar" =
      symmetric || singleNonpolarBond || (!hasPolarBond && lonePairs === 0)
        ? "nonpolar"
        : "polar";

    centers.push({
      atomId,
      element: atom.element,
      charge: atom.charge,
      bondingDomains,
      implicitHydrogens,
      lonePairs,
      stericNumber,
      notation: formatNotation(bondingDomains, lonePairs),
      hybridization: hybridizationFor(stericNumber),
      electronGeometry: electronGeometryFor(stericNumber),
      molecularGeometry,
      idealAngle: idealAngleFor(stericNumber, lonePairs),
      drawnAngles: measureDrawnAngles(mol, atomId, touching),
      bonds,
      dipole,
    });
  }

  if (centers.length === 0) {
    return { status: "unavailable", reason: "no-main-group-atoms" };
  }
  return { status: "ok", centers };
}
