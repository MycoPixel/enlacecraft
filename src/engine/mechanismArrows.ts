import type { Annotation, ArrowAnnotation, Molecule, Point } from "../types/chemistry";
import { defaultLonePairPosition } from "../model/lonePairs";
import { maxValenceFor, usedValence } from "../model/valence";

/**
 * Read-only validation of curved mechanism arrows (electron pushing).
 *
 * Arrows are stored as geometry only — two endpoints, a bulge and a style —
 * with no atom/bond ids (see ArrowAnnotation). So this module infers what
 * each end is pointing at from the drawing at check time. It deliberately
 * never edits the molecule or the annotations: issues are explanations, in
 * the same spirit as the valence warning popover.
 *
 * What it can catch without predicting products:
 *  - an endpoint that isn't on an atom, bond or lone pair;
 *  - an electron-pair arrow with no visible electron source;
 *  - a fishhook (one-electron) arrow that doesn't start at a radical or bond;
 *  - a full arrow starting at a radical;
 *  - an arrow that starts and ends on the same atom/bond;
 *  - several arrows drawing more electrons from one lone pair than it has;
 *  - a full-valence target atom (as a hint to check for a missing leaving
 *    group or charge, not as a hard error).
 *
 * The endpoint tolerance is intentionally larger than a normal click hit:
 * arrows are not snapped to atom centres, and students often stop just
 * outside a label. Bond hits stay tighter so a tail near an atom isn't
 * mistaken for the middle of its bond.
 */
const ATOM_BIND_RADIUS = 22;
const BOND_BIND_RADIUS = 10;
const LONE_PAIR_BIND_RADIUS = 16;
const MIN_READABLE_LENGTH = 8;

export type MechanismSeverity = "warning" | "info";

export type MechanismIssueCode =
  | "degenerateArrow"
  | "unboundSource"
  | "unboundTarget"
  | "noElectronSource"
  | "fishhookWithoutRadical"
  | "fullArrowFromRadical"
  | "sourceEqualsTarget"
  | "sourceOverused"
  | "targetSaturated";

export type MechanismFeature =
  | { kind: "lonePair"; atomId: string; index: number }
  | { kind: "radical"; atomId: string }
  | { kind: "atom"; atomId: string }
  | { kind: "bond"; bondId: string }
  | { kind: "none" };

export interface MechanismIssue {
  id: string;
  code: MechanismIssueCode;
  severity: MechanismSeverity;
  arrowId: string;
  messageKey: string;
  params?: Record<string, string | number>;
  atomIds?: string[];
  bondIds?: string[];
}

export interface MechanismArrowBinding {
  arrowId: string;
  source: MechanismFeature;
  target: MechanismFeature;
}

export interface MechanismValidation {
  /** Number of curved/fishhook arrows examined. */
  arrowCount: number;
  /** Curved or fishhook arrows, in annotation insertion order. */
  arrows: ArrowAnnotation[];
  bindings: MechanismArrowBinding[];
  issues: MechanismIssue[];
}

export function isMechanismArrow(arrow: ArrowAnnotation): boolean {
  return arrow.variant === "curved" || arrow.variant === "curvedReverse" || arrow.barb === "single";
}

function pointSegmentDistance(pt: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2));
  return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
}

function atomTag(mol: Molecule, atomId: string): string {
  const index = Object.keys(mol.atoms).indexOf(atomId);
  return `${mol.atoms[atomId]?.element ?? "?"}${index + 1}`;
}

interface FeatureHit {
  feature: MechanismFeature;
  distance: number;
}

function nearestFeature(
  mol: Molecule,
  pt: Point,
  lonePairPositions: Map<string, Point[]>,
): FeatureHit {
  let best: FeatureHit = { feature: { kind: "none" }, distance: Infinity };

  const consider = (feature: MechanismFeature, distance: number, limit: number) => {
    if (distance <= limit && distance < best.distance) best = { feature, distance };
  };

  for (const id in mol.atoms) {
    const atom = mol.atoms[id];
    const atomDistance = Math.hypot(atom.x - pt.x, atom.y - pt.y);
    // Rank actual features by distance: a target can legitimately be a bond
    // even when an atom's generous radius is nearby. Sources additionally
    // treat a nearby atom as its lone pair/radical (see resolveSource).
    consider({ kind: "atom", atomId: id }, atomDistance, ATOM_BIND_RADIUS);

    const pairs = lonePairPositions.get(id) ?? [];
    pairs.forEach((pair, index) => {
      consider(
        { kind: "lonePair", atomId: id, index },
        Math.hypot(pair.x - pt.x, pair.y - pt.y),
        LONE_PAIR_BIND_RADIUS,
      );
    });
  }

  for (const id in mol.bonds) {
    const bond = mol.bonds[id];
    const a1 = mol.atoms[bond.a1];
    const a2 = mol.atoms[bond.a2];
    if (!a1 || !a2) continue;
    consider({ kind: "bond", bondId: id }, pointSegmentDistance(pt, a1, a2), BOND_BIND_RADIUS);
  }

  return best;
}

function resolveSource(
  mol: Molecule,
  arrow: ArrowAnnotation,
  lonePairPositions: Map<string, Point[]>,
): FeatureHit {
  const pt = { x: arrow.x1, y: arrow.y1 };
  const hit = nearestFeature(mol, pt, lonePairPositions);
  if (hit.feature.kind === "atom") {
    const atom = mol.atoms[hit.feature.atomId];
    if (atom?.radical) return { feature: { kind: "radical", atomId: atom.id }, distance: hit.distance };
    // A tail drawn at (or just beside) an atom with shown lone pairs is the
    // conventional "start from these electrons" shorthand even if it misses
    // the dots themselves.
    const pairs = lonePairPositions.get(atom.id) ?? [];
    if (pairs.length > 0) {
      let nearest = 0;
      let nearestDistance = Infinity;
      pairs.forEach((pair, index) => {
        const d = Math.hypot(pair.x - pt.x, pair.y - pt.y);
        if (d < nearestDistance) {
          nearestDistance = d;
          nearest = index;
        }
      });
      return { feature: { kind: "lonePair", atomId: atom.id, index: nearest }, distance: nearestDistance };
    }
  }
  return hit;
}

function featureKey(feature: MechanismFeature): string | null {
  if (feature.kind === "none") return null;
  if (feature.kind === "bond") return `bond:${feature.bondId}`;
  return `atom:${feature.atomId}`;
}

/**
 * Validates all curved/fishhook arrows in a drawing. Pure: returns a report
 * and leaves the molecule and annotations untouched.
 */
export function validateMechanismArrows(
  mol: Molecule,
  annotations: Record<string, Annotation>,
): MechanismValidation {
  const arrows = Object.values(annotations)
    .filter((a): a is ArrowAnnotation => a.kind === "arrow")
    .filter(isMechanismArrow)
    .sort((a, b) => (a.zOrder ?? 0) - (b.zOrder ?? 0) || a.id.localeCompare(b.id));

  // Lone-pair screen positions are needed repeatedly (binding and the
  // "no visible source" rule); compute them once per validation.
  const lonePairPositions = new Map<string, Point[]>();
  for (const id in mol.atoms) {
    const atom = mol.atoms[id];
    if (!atom.lonePairs) continue;
    const positions: Point[] = [];
    for (let i = 0; i < atom.lonePairs; i++) {
      const local = atom.lonePairOffsets?.[i] ?? defaultLonePairPosition(mol, id, i, atom.lonePairs);
      positions.push({ x: atom.x + local.x, y: atom.y + local.y });
    }
    lonePairPositions.set(id, positions);
  }

  const issues: MechanismIssue[] = [];
  const bindings: MechanismArrowBinding[] = [];
  const lonePairUse = new Map<string, number>();

  const addIssue = (
    arrow: ArrowAnnotation,
    code: MechanismIssueCode,
    severity: MechanismSeverity,
    messageKey: string,
    params?: Record<string, string | number>,
    atomIds?: string[],
    bondIds?: string[],
  ) => {
    issues.push({
      id: `${arrow.id}:${code}`,
      code,
      severity,
      arrowId: arrow.id,
      messageKey,
      params,
      atomIds,
      bondIds,
    });
  };

  for (const arrow of arrows) {
    const length = Math.hypot(arrow.x2 - arrow.x1, arrow.y2 - arrow.y1);
    if (!Number.isFinite(length) || length < MIN_READABLE_LENGTH) {
      addIssue(arrow, "degenerateArrow", "warning", "mechanism.degenerateArrow");
      bindings.push({ arrowId: arrow.id, source: { kind: "none" }, target: { kind: "none" } });
      continue;
    }

    const source = resolveSource(mol, arrow, lonePairPositions).feature;
    const target = nearestFeature(mol, { x: arrow.x2, y: arrow.y2 }, lonePairPositions).feature;
    bindings.push({ arrowId: arrow.id, source, target });

    if (source.kind === "none") {
      addIssue(arrow, "unboundSource", "warning", "mechanism.unboundSource");
    }
    if (target.kind === "none") {
      addIssue(arrow, "unboundTarget", "warning", "mechanism.unboundTarget");
    }
    if (source.kind === "none" || target.kind === "none") continue;

    if (featureKey(source) !== null && featureKey(source) === featureKey(target)) {
      addIssue(arrow, "sourceEqualsTarget", "warning", "mechanism.sourceEqualsTarget");
    }

    const fishhook = arrow.barb === "single";
    if (fishhook) {
      if (source.kind === "atom" || source.kind === "lonePair") {
        addIssue(
          arrow,
          "fishhookWithoutRadical",
          "warning",
          "mechanism.fishhookWithoutRadical",
        );
      }
    } else {
      if (source.kind === "radical") {
        addIssue(arrow, "fullArrowFromRadical", "warning", "mechanism.fullArrowFromRadical");
      }
      if (source.kind === "atom") {
        const atom = mol.atoms[(source as { atomId: string }).atomId];
        if (atom && atom.charge >= 0) {
          addIssue(
            arrow,
            "noElectronSource",
            "warning",
            "mechanism.noElectronSource",
            { atom: atomTag(mol, atom.id) },
            [atom.id],
          );
        }
      }
    }

    if (source.kind === "lonePair") {
      const key = `${source.atomId}:${source.index}`;
      const used = (lonePairUse.get(key) ?? 0) + (fishhook ? 1 : 2);
      lonePairUse.set(key, used);
      if (used > 2) {
        addIssue(
          arrow,
          "sourceOverused",
          "warning",
          "mechanism.sourceOverused",
          { atom: atomTag(mol, source.atomId) },
          [source.atomId],
        );
      }
    }

    // A full-valence atom may still be a valid target if a leaving group
    // departs in the same step; phrase this as a hint, not an error.
    if (!fishhook && target.kind === "atom") {
      const atom = mol.atoms[target.atomId];
      if (atom && !atom.group && !atom.ignoreValence && atom.charge <= 0) {
        const max = maxValenceFor(mol, atom.id);
        if (max > 0 && usedValence(mol, atom.id) >= max) {
          addIssue(
            arrow,
            "targetSaturated",
            "info",
            "mechanism.targetSaturated",
            { atom: atomTag(mol, atom.id) },
            [atom.id],
          );
        }
      }
    }
  }

  return { arrowCount: arrows.length, arrows, bindings, issues };
}
