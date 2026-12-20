import type { Atom, Bond, Molecule } from "../types/chemistry";
import { atomAdjacency, implicitH } from "../model/valence";
import { findRings, isKekulizedRing } from "./aromaticRings";

/**
 * Acid–base site perception and pH speciation.
 *
 * The app already knows connectivity, bond orders, formal charges and
 * implicit hydrogens; this module adds the smallest curated layer needed to
 * answer the question a pH exercise asks: *which groups in this drawing can
 * gain or lose a proton, and what is their average charge at a given pH?*
 *
 * ## What is modelled
 *
 * Each recognised group is a monoprotic site with a typical textbook pKa
 * (overridable per site in the panel). Amidine and guanidine C(=N)N groups
 * are treated as one conjugated base, not as an amine plus an unreachable
 * imine; this is what keeps arginine's side chain monoprotic.
 * For an acid site (carboxylic acid, phenol, ...), the protonated form is
 * neutral and the deprotonated form is −1. For a base site (an amine, a
 * pyridine-like nitrogen, ...), the protonated form is +1 and the
 * deprotonated form is neutral. Both use the same Henderson–Hasselbalch
 * fraction:
 *
 *   fraction protonated = 1 / (1 + 10^(pH − pKa))
 *
 * with `pKa` always the *conjugate acid's* pKa. That one curve gives the
 * acid's [HA]/[A⁻] ratio and the base's [BH⁺]/[B] ratio, so the evaluator
 * does not need two nearly-identical branches.
 *
 * ## What is deliberately *not* modelled
 *
 * Sites are treated independently. That is the usual general-chemistry
 * approximation and it is exact for a molecule with one ionizable group,
 * but a polyprotic acid's microstates are correlated: at pH 7 a phosphate
 * is mostly HPO₄²⁻, not a mixture of fully protonated and fully
 * deprotonated molecules. Summing independent average charges gives the
 * right *average* charge (which is what the panel shows) without pretending
 * to know the microstate distribution.
 *
 * pKa values are typical values for the group, not a prediction. α-amino
 * and α-hydroxy acids get their lowered carboxyl pKa from a simple
 * neighbour check; otherwise substituent and resonance effects are not
 * attempted. Groups that are not recognised are simply absent from the
 * list, and the panel says so rather than inventing a pKa.
 */

export type AcidBaseSiteKind =
  | "carboxylicAcid"
  | "sulfonicAcid"
  | "sulfuricAcid"
  | "phosphate"
  | "phenol"
  | "alcohol"
  | "thiol"
  | "thiophenol"
  | "amidine"
  | "guanidine"
  | "amine"
  | "aniline"
  | "pyridine"
  | "imidazole"
  | "pyrazole"
  | "diazine"
  | "triazine"
  | "triazole";

/** One ionizable group. */
export interface AcidBaseSite {
  /** Stable within a drawing: `${kind}:${atomId}` (plus a stage suffix). */
  id: string;
  kind: AcidBaseSiteKind;
  /** An acid loses a proton; a base gains one. */
  type: "acid" | "base";
  /** The atom that carries the proton/charge (O, S or N). */
  atomId: string;
  /** pKa of the conjugate acid, after any user override. */
  pKa: number;
  /** The recognised group's typical pKa, before any user override. This is
   *  what the panel resets to and can show as a hint while editing. */
  defaultPKa: number;
  /** 1-based deprotonation stage for polyprotic groups (phosphate,
   *  sulfuric acid), for display only. */
  stage?: number;
}

export type AcidBaseAnalysis =
  | { status: "empty" }
  | {
      status: "ok";
      sites: AcidBaseSite[];
      /** Charge on atoms that are not part of an ionizable site — a
       *  quaternary ammonium, a counter-ion, a nitro group, etc. */
      fixedCharge: number;
    };

export interface EvaluatedAcidBaseSite extends AcidBaseSite {
  /** Fraction in the protonated form (HA for acids, BH⁺ for bases). */
  fractionProtonated: number;
  /** Fraction in the deprotonated form (A⁻ for acids, B for bases). */
  fractionDeprotonated: number;
  /** Average charge contributed by this site at the current pH. */
  charge: number;
  dominant: "protonated" | "deprotonated";
}

export interface AcidBaseState {
  pH: number;
  sites: EvaluatedAcidBaseSite[];
  fixedCharge: number;
  /** Sum of the fixed charge and every site's average charge. */
  netCharge: number;
}

interface Neighbour {
  atom: Atom;
  bond: Bond;
}

/**
 * Henderson–Hasselbalch: the fraction of a group in its protonated form,
 * where `pKa` is the conjugate acid's pKa for both acids and bases.
 * Clamped at the extremes so a pH far from the pKa doesn't overflow.
 */
export function protonatedFraction(pH: number, pKa: number): number {
  const exponent = pH - pKa;
  // 10^30 is already far below any fraction this panel displays; clamping
  // there keeps an extreme slider value from producing subnormal noise.
  if (exponent > 30) return 0;
  if (exponent < -30) return 1;
  return 1 / (1 + 10 ** exponent);
}

function makeSite(
  kind: AcidBaseSiteKind,
  type: "acid" | "base",
  atomId: string,
  pKa: number,
  stage?: number,
): AcidBaseSite {
  return {
    id: `${kind}:${atomId}${stage ? `:${stage}` : ""}`,
    kind,
    type,
    atomId,
    pKa,
    defaultPKa: pKa,
    ...(stage ? { stage } : {}),
  };
}

function buildNeighbourMap(mol: Molecule): Map<string, Neighbour[]> {
  const adjacency = atomAdjacency(mol);
  const map = new Map<string, Neighbour[]>();
  for (const id of Object.keys(mol.atoms)) {
    const result: Neighbour[] = [];
    for (const bond of adjacency.get(id) ?? []) {
      const otherId = bond.a1 === id ? bond.a2 : bond.a1;
      const atom = mol.atoms[otherId];
      if (atom) result.push({ atom, bond });
    }
    map.set(id, result);
  }
  return map;
}

function heavyNeighbours(neighbours: Neighbour[]): Neighbour[] {
  return neighbours.filter((n) => n.atom.element !== "H");
}

/** True when an abbreviated group or query atom is directly attached. The
 *  stored substructure behind such an atom is invisible here, and those
 *  groups shift pKa values by amounts this model cannot see (Boc, Fmoc,
 *  Ph, ...), so the site is left out rather than assigned a misleading
 *  generic value. */
function hasOpaqueNeighbour(neighbours: Neighbour[]): boolean {
  return neighbours.some((n) => n.atom.group || n.atom.queryProps);
}

/** Implicit + explicitly drawn hydrogens on one atom. */
function hydrogenCount(mol: Molecule, atomId: string, neighbours: Neighbour[]): number {
  return implicitH(mol, atomId) + neighbours.filter((n) => n.atom.element === "H").length;
}

function hasDoubleBondTo(neighbours: Neighbour[], element: string): boolean {
  return neighbours.some((n) => n.bond.order === 2 && n.atom.element === element);
}

/** True when this nitrogen is attached to a carbonyl/thiocarbonyl or a
 *  sulfonyl/phosphoryl group — the lone pair is delocalised, so the simple
 *  amine pKa would be wrong. */
function isAmideLike(
  neighbours: Neighbour[],
  neighbourMap: Map<string, Neighbour[]>,
): boolean {
  for (const { atom, bond } of neighbours) {
    if (bond.order !== 1) continue;
    if (atom.element === "C") {
      const carbonNeighbours = neighbourMap.get(atom.id) ?? [];
      if (hasDoubleBondTo(carbonNeighbours, "O") || hasDoubleBondTo(carbonNeighbours, "S")) {
        return true;
      }
    }
    if (atom.element === "S" || atom.element === "P") {
      const centralNeighbours = neighbourMap.get(atom.id) ?? [];
      if (hasDoubleBondTo(centralNeighbours, "O")) return true;
    }
  }
  return false;
}

/** A single-bonded oxygen that could carry an acidic proton: one heavy
 *  neighbour, neutral or anionic, with an H or a negative charge. */
function isAcidicOxygen(
  mol: Molecule,
  atom: Atom,
  neighbours: Neighbour[],
): boolean {
  if (atom.element !== "O" || atom.charge > 0) return false;
  if (heavyNeighbours(neighbours).length !== 1) return false;
  return hydrogenCount(mol, atom.id, neighbours) >= 1 || atom.charge <= -1;
}

function isAcidicSulfur(
  mol: Molecule,
  atom: Atom,
  neighbours: Neighbour[],
): boolean {
  if (atom.element !== "S" || atom.charge > 0) return false;
  if (heavyNeighbours(neighbours).length !== 1) return false;
  return hydrogenCount(mol, atom.id, neighbours) >= 1 || atom.charge <= -1;
}

/**
 * The carboxyl pKa is lowered by an adjacent amino or hydroxy group (the
 * α-amino/α-hydroxy acid effect) and by direct attachment to an aromatic
 * ring (benzoic acid). This is a deliberately small substituent model, not
 * a Hammett/Taft correlation.
 */
function carboxylicAcidPKa(
  alpha: Neighbour | undefined,
  aromaticAtoms: Set<string>,
  neighbourMap: Map<string, Neighbour[]>,
): number {
  if (!alpha) return 4.5;
  if (alpha.atom.element === "C" && aromaticAtoms.has(alpha.atom.id)) return 4.2;
  if (alpha.atom.element === "C") {
    const alphaNeighbours = neighbourMap.get(alpha.atom.id) ?? [];
    if (alphaNeighbours.some((n) => n.bond.order === 1 && n.atom.element === "N")) return 2.3;
    if (alphaNeighbours.some((n) => n.bond.order === 1 && n.atom.element === "O")) return 3.8;
  }
  return 4.5;
}

export function analyzeAcidBase(mol: Molecule): AcidBaseAnalysis {
  const atomIds = Object.keys(mol.atoms);
  if (atomIds.length === 0) return { status: "empty" };

  const neighbourMap = buildNeighbourMap(mol);
  const atomOrder = new Map(atomIds.map((id, index) => [id, index]));

  // Aromatic rings are found with the Kekulé-alternation test rather than
  // the full Hückel analysis: it is cheap, offline, and matches this app's
  // own ring templates. A ring drawn with an inscribed circle still has its
  // alternating bonds underneath, so this sees it too.
  const aromaticRings = findRings(mol).filter((ring) => isKekulizedRing(mol, ring));
  const aromaticAtoms = new Set(aromaticRings.flat());
  const ringsByAtom = new Map<string, string[][]>();
  for (const ring of aromaticRings) {
    for (const atomId of ring) {
      const list = ringsByAtom.get(atomId) ?? [];
      list.push(ring);
      ringsByAtom.set(atomId, list);
    }
  }

  const sites: AcidBaseSite[] = [];
  const claimed = new Set<string>();
  /** Records a site and claims every atom that belongs to it, so later
   *  passes cannot reinterpret e.g. the other nitrogens of a guanidine as
   *  independent amines. */
  const addSite = (site: AcidBaseSite, memberAtomIds: readonly string[] = [site.atomId]) => {
    sites.push(site);
    for (const atomId of memberAtomIds) claimed.add(atomId);
  };

  // ---- Acids with a central atom first, so their oxygens are claimed
  // before the generic alcohol/phenol pass sees them. ----

  for (const atomId of atomIds) {
    const atom = mol.atoms[atomId];
    if (atom.group || atom.queryProps) continue;
    const neighbours = neighbourMap.get(atomId) ?? [];
    if (hasOpaqueNeighbour(neighbours)) continue;

    if (atom.element === "C") {
      const doubleO = neighbours.filter((n) => n.bond.order === 2 && n.atom.element === "O");
      if (doubleO.length !== 1) continue;
      const singleOs = neighbours.filter(
        (n) =>
          n.bond.order === 1 &&
          n.atom.element === "O" &&
          isAcidicOxygen(mol, n.atom, neighbourMap.get(n.atom.id) ?? []),
      );
      if (singleOs.length === 0) continue;
      const alpha = neighbours.find(
        (n) => n.atom.id !== doubleO[0].atom.id && !singleOs.some((o) => o.atom.id === n.atom.id),
      );
      const pKa = carboxylicAcidPKa(alpha, aromaticAtoms, neighbourMap);
      for (const oxygen of singleOs) {
        if (claimed.has(oxygen.atom.id)) continue;
        addSite(makeSite("carboxylicAcid", "acid", oxygen.atom.id, pKa));
      }
      continue;
    }

    if (atom.element === "P") {
      const doubleOs = neighbours.filter((n) => n.bond.order === 2 && n.atom.element === "O");
      if (doubleOs.length === 0) continue;
      const acidicOs = neighbours.filter(
        (n) =>
          n.bond.order === 1 &&
          n.atom.element === "O" &&
          isAcidicOxygen(mol, n.atom, neighbourMap.get(n.atom.id) ?? []),
      );
      if (acidicOs.length === 0) continue;
      // Standard phosphate pKas. One acidic O is a diester (~1.5), three
      // are phosphoric acid; the middle case is a monoester.
      const pKas =
        acidicOs.length >= 3
          ? [2.15, 7.20, 12.35]
          : acidicOs.length === 2
            ? [2.15, 7.20]
            : [1.5];
      acidicOs
        .sort((a, b) => (atomOrder.get(a.atom.id) ?? 0) - (atomOrder.get(b.atom.id) ?? 0))
        .forEach((oxygen, index) => {
          if (claimed.has(oxygen.atom.id)) return;
          addSite(makeSite("phosphate", "acid", oxygen.atom.id, pKas[index] ?? pKas[pKas.length - 1], index + 1));
        });
      continue;
    }

    if (atom.element === "S") {
      const doubleOs = neighbours.filter((n) => n.bond.order === 2 && n.atom.element === "O");
      if (doubleOs.length < 2) continue;
      const acidicOs = neighbours.filter(
        (n) =>
          n.bond.order === 1 &&
          n.atom.element === "O" &&
          isAcidicOxygen(mol, n.atom, neighbourMap.get(n.atom.id) ?? []),
      );
      if (acidicOs.length === 0) continue;
      const kind: AcidBaseSiteKind = acidicOs.length >= 2 ? "sulfuricAcid" : "sulfonicAcid";
      const pKas = acidicOs.length >= 2 ? [-3.0, 1.99] : [-1.0];
      acidicOs
        .sort((a, b) => (atomOrder.get(a.atom.id) ?? 0) - (atomOrder.get(b.atom.id) ?? 0))
        .forEach((oxygen, index) => {
          if (claimed.has(oxygen.atom.id)) return;
          addSite(makeSite(kind, "acid", oxygen.atom.id, pKas[index] ?? pKas[pKas.length - 1], index + 1));
        });
    }
  }

  // ---- Single-atom acids: phenol/alcohol and thiol/thiophenol. ----

  for (const atomId of atomIds) {
    const atom = mol.atoms[atomId];
    if (claimed.has(atomId) || atom.group || atom.queryProps) continue;
    const neighbours = neighbourMap.get(atomId) ?? [];
    const heavy = heavyNeighbours(neighbours);
    if (heavy.length !== 1 || heavy[0].bond.order !== 1) continue;
    const attached = heavy[0].atom;
    if (attached.group || attached.queryProps) continue;

    if (isAcidicOxygen(mol, atom, neighbours)) {
      const aromatic = aromaticAtoms.has(attached.id);
      addSite(
        makeSite(
          aromatic ? "phenol" : "alcohol",
          "acid",
          atomId,
          aromatic ? 10.0 : 16.0,
        ),
      );
      continue;
    }

    if (isAcidicSulfur(mol, atom, neighbours)) {
      const aromatic = aromaticAtoms.has(attached.id);
      addSite(
        makeSite(
          aromatic ? "thiophenol" : "thiol",
          "acid",
          atomId,
          aromatic ? 6.5 : 10.5,
        ),
      );
    }
  }

  // ---- Amidine and guanidine bases. ----
  //
  // A C(=N)N fragment is one conjugated base, not an ordinary amine plus an
  // unreachable imine. Treating the single-bonded NH2 groups as independent
  // amines (the generic pass below) over-protonates arginine: it gains two
  // protons on the guanidine instead of one. The proton belongs on the imine
  // nitrogen, so that is the site this pass reports and claims the whole
  // group against later passes.

  for (const atomId of atomIds) {
    const atom = mol.atoms[atomId];
    if (atom.element !== "C" || atom.group || atom.queryProps) continue;
    if (aromaticAtoms.has(atomId)) continue;
    const neighbours = neighbourMap.get(atomId) ?? [];
    if (hasOpaqueNeighbour(neighbours)) continue;
    // An amide/urea carbon already has its double bond to O or S; leave it
    // to the ordinary (non-basic) nitrogen rules.
    if (neighbours.some((n) => n.bond.order === 2 && (n.atom.element === "O" || n.atom.element === "S"))) {
      continue;
    }

    const doubleNs = neighbours.filter((n) => n.bond.order === 2 && n.atom.element === "N");
    if (doubleNs.length !== 1) continue;
    const allNs = neighbours.filter((n) => n.atom.element === "N");
    const singleNs = neighbours.filter(
      (n) => n.bond.order === 1 && n.atom.element === "N" && n.atom.charge === 0,
    );
    // Guanidine has three nitrogens (one imine, two amino); amidine has two
    // (one imine, one amino). Anything else is outside this simple model.
    if (singleNs.length !== allNs.length - 1) continue;
    if (allNs.length !== 2 && allNs.length !== 3) continue;
    if (allNs.some((n) => aromaticAtoms.has(n.atom.id) || n.atom.group || n.atom.queryProps)) {
      continue;
    }
    if (allNs.some((n) => claimed.has(n.atom.id))) continue;

    // The central guanidine carbon has no other heavy substituent; an
    // amidine carbon may carry one carbon substituent. Both keep the two
    // single-bonded nitrogens out of other double bonds, so this really is a
    // conjugated C(=N)N group rather than a coincidental neighbour.
    const nonNitrogenHeavy = heavyNeighbours(neighbours).filter((n) => n.atom.element !== "N");
    if (allNs.length === 3 && nonNitrogenHeavy.length > 0) continue;
    if (allNs.length === 2 && nonNitrogenHeavy.length > 1) continue;
    let valid = true;
    for (const nitrogen of singleNs) {
      const nitrogenNeighbours = neighbourMap.get(nitrogen.atom.id) ?? [];
      if (nitrogenNeighbours.some((n) => n.bond.order !== 1)) {
        valid = false;
        break;
      }
    }
    if (!valid) continue;

    const guanidine = allNs.length === 3;
    // An already-protonated guanidinium may carry the +1 on its imine
    // nitrogen (the usual Lewis form). Follow that atom so changing pH
    // removes the proton from the same place the drawing shows it.
    const target = allNs.find((n) => n.atom.charge === 1)?.atom ?? doubleNs[0].atom;
    const substituted = singleNs.some(
      (n) => heavyNeighbours(neighbourMap.get(n.atom.id) ?? []).length > 1,
    );
    const attachedToAromatic = neighbours.some(
      (n) => n.atom.element === "C" && aromaticAtoms.has(n.atom.id),
    );
    const pKa = guanidine
      ? substituted
        ? 12.5
        : 13.6
      : attachedToAromatic
        ? 11.6
        : 12.4;

    addSite(
      makeSite(guanidine ? "guanidine" : "amidine", "base", target.id, pKa),
      allNs.map((n) => n.atom.id),
    );
  }

  // ---- Amines that are not in an aromatic ring. ----

  for (const atomId of atomIds) {
    const atom = mol.atoms[atomId];
    if (claimed.has(atomId) || atom.group || atom.queryProps) continue;
    if (atom.element !== "N" || aromaticAtoms.has(atomId)) continue;
    const neighbours = neighbourMap.get(atomId) ?? [];
    if (hasOpaqueNeighbour(neighbours)) continue;
    // Imines, nitriles, nitro groups and N-oxides are outside this model.
    if (neighbours.some((n) => n.bond.order !== 1)) continue;
    const hydrogens = hydrogenCount(mol, atomId, neighbours);
    const degree = heavyNeighbours(neighbours).length + hydrogens;
    const neutralAmine = degree === 3 && atom.charge === 0;
    const ammonium = degree === 4 && atom.charge === 1 && hydrogens >= 1;
    if (!neutralAmine && !ammonium) continue;
    if (isAmideLike(neighbours, neighbourMap)) continue;

    const aromaticNeighbour = neighbours.some(
      (n) => n.atom.element === "C" && aromaticAtoms.has(n.atom.id),
    );
    addSite(
      makeSite(
        aromaticNeighbour ? "aniline" : "amine",
        "base",
        atomId,
        aromaticNeighbour ? 4.6 : 9.8,
      ),
    );
  }

  // ---- Pyridine-like aromatic nitrogens. ----

  for (const atomId of atomIds) {
    const atom = mol.atoms[atomId];
    if (claimed.has(atomId) || atom.group || atom.queryProps) continue;
    if (atom.element !== "N" || !aromaticAtoms.has(atomId)) continue;
    const neighbours = neighbourMap.get(atomId) ?? [];
    const rings = ringsByAtom.get(atomId) ?? [];
    if (rings.length === 0) continue;
    const ring = [...rings].sort((a, b) => a.length - b.length)[0];
    const ringNeighbours = neighbours.filter((n) => ring.includes(n.atom.id));
    if (ringNeighbours.length !== 2) continue;

    // A pyridine-like N has one double and one single ring bond. Pyrrole's
    // N has two single ring bonds; its lone pair is part of the aromatic
    // sextet, so it is not a basic site.
    const hasDoubleRingBond = ringNeighbours.some((n) => n.bond.order === 2);
    if (!hasDoubleRingBond) continue;

    const extra = neighbours.filter((n) => !ring.includes(n.atom.id));
    const extraHeavy = extra.filter((n) => n.atom.element !== "H");
    const extraHydrogens =
      extra.filter((n) => n.atom.element === "H").length + implicitH(mol, atomId);
    const isPyridinium =
      atom.charge === 1 && extraHeavy.length === 0 && extraHydrogens >= 1;
    const isNeutralBase =
      atom.charge === 0 && extraHeavy.length === 0 && extraHydrogens === 0;
    // N-alkylpyridinium is a permanent charge, not an ionizable site; so is
    // any other substitution pattern this rule doesn't recognise.
    if (!isPyridinium && !isNeutralBase) continue;

    const countN = ring.filter((id) => mol.atoms[id]?.element === "N").length;
    let kind: AcidBaseSiteKind = "pyridine";
    let pKa = 5.2;
    if (ring.length === 5) {
      if (countN >= 3) {
        kind = "triazole";
        pKa = 1.0;
      } else if (countN === 2) {
        const index = ring.indexOf(atomId);
        const before = ring[(index - 1 + ring.length) % ring.length];
        const after = ring[(index + 1) % ring.length];
        const adjacentN =
          mol.atoms[before]?.element === "N" || mol.atoms[after]?.element === "N";
        kind = adjacentN ? "pyrazole" : "imidazole";
        pKa = adjacentN ? 2.5 : 6.0;
      }
    } else if (ring.length === 6) {
      if (countN >= 3) {
        kind = "triazine";
        pKa = 0.5;
      } else if (countN === 2) {
        kind = "diazine";
        pKa = 1.5;
      }
    }
    addSite(makeSite(kind, "base", atomId, pKa));
  }

  // Charges on atoms that are not an ionizable site remain fixed. This is
  // what keeps a quaternary ammonium or a sodium counter-ion from being
  // silently cancelled by the pH slider.
  const siteAtoms = new Set(sites.map((site) => site.atomId));
  let fixedCharge = 0;
  for (const atom of Object.values(mol.atoms)) {
    if (!siteAtoms.has(atom.id)) fixedCharge += atom.charge;
  }

  // A per-atom pKa override is a teaching aid, not a change to the drawing:
  // it replaces the group's typical value while defaultPKa keeps the reset
  // target visible. Invalid values are ignored rather than trusted here;
  // project import already rejects them at the boundary.
  for (const site of sites) {
    const override = mol.atoms[site.atomId]?.acidBasePKa;
    if (typeof override === "number" && Number.isFinite(override)) site.pKa = override;
  }

  sites.sort(
    (a, b) =>
      a.pKa - b.pKa ||
      (atomOrder.get(a.atomId) ?? 0) - (atomOrder.get(b.atomId) ?? 0),
  );

  return { status: "ok", sites, fixedCharge };
}

export function evaluateAcidBase(
  analysis: Extract<AcidBaseAnalysis, { status: "ok" }>,
  pH: number,
): AcidBaseState {
  let netCharge = analysis.fixedCharge;
  const sites = analysis.sites.map((site) => {
    const fractionProtonated = protonatedFraction(pH, site.pKa);
    const fractionDeprotonated = 1 - fractionProtonated;
    const charge =
      site.type === "acid" ? -fractionDeprotonated : fractionProtonated;
    netCharge += charge;
    return {
      ...site,
      fractionProtonated,
      fractionDeprotonated,
      charge,
      dominant:
        fractionProtonated >= 0.5 ? ("protonated" as const) : ("deprotonated" as const),
    };
  });
  return {
    pH,
    sites,
    fixedCharge: analysis.fixedCharge,
    netCharge,
  };
}

function removeOneHydrogen(
  atoms: Record<string, Atom>,
  bonds: Record<string, Bond>,
  atomId: string,
): void {
  for (const bond of Object.values(bonds)) {
    const otherId = bond.a1 === atomId ? bond.a2 : bond.a2 === atomId ? bond.a1 : null;
    if (!otherId || atoms[otherId]?.element !== "H") continue;
    delete bonds[bond.id];
    delete atoms[otherId];
    return;
  }
}

/** Which protonation form the structure preview should draw. */
export type AcidBasePreviewForm = "protonated" | "deprotonated";

/**
 * A copy of the drawing with every recognised site switched to a protonation
 * state. By default that is the state that dominates at `state.pH`; passing
 * a `form` instead forces every site into the same all-protonated or
 * all-deprotonated form for side-by-side teaching.
 *
 * This is what the pH panel draws as its structure preview. It changes only
 * formal charges (and removes one explicitly drawn hydrogen when moving to
 * the less protonated form); implicit hydrogens then follow from the app's
 * ordinary valence rules. The original molecule is never mutated, so the
 * canvas, undo history and autosave stay untouched.
 *
 * "Dominant" means the larger side of each independent Henderson–Hasselbalch
 * curve. For a polyprotic acid with well-separated pKa values that is also
 * the dominant microstate, which is the useful teaching picture; the caveat
 * in the panel says the model is still an approximation.
 */
export function protonationStateAt(
  mol: Molecule,
  state: AcidBaseState,
  form: "dominant" | AcidBasePreviewForm = "dominant",
): Molecule {
  const atoms: Record<string, Atom> = { ...mol.atoms };
  const bonds: Record<string, Bond> = { ...mol.bonds };
  let changed = false;

  for (const site of state.sites) {
    const atom = atoms[site.atomId];
    if (!atom) continue;

    const protonated =
      form === "dominant" ? site.dominant === "protonated" : form === "protonated";
    const desiredCharge =
      site.type === "acid" ? (protonated ? 0 : -1) : protonated ? 1 : 0;
    if (atom.charge === desiredCharge) continue;

    // Losing a proton is the only direction that can leave an explicitly
    // drawn H with one bond too many; adding one is handled by implicit-H
    // completion in the renderer.
    if (desiredCharge === atom.charge - 1) {
      removeOneHydrogen(atoms, bonds, site.atomId);
    }
    atoms[site.atomId] = { ...atom, charge: desiredCharge };
    changed = true;
  }

  return changed ? { ...mol, atoms, bonds } : mol;
}
