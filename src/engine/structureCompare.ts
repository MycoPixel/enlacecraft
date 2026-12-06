import { CanonizerUtil, Molecule as OCLMolecule } from "openchemlib";
import type { Molecule } from "../types/chemistry";
import { exportMol } from "../io/molfile";
import { computeFormula, parseSimpleFormula } from "../model/valence";

/**
 * Structural identity for practice/check mode.
 *
 * The drawing app can already *produce* an answer — name it, predict its
 * spectrum, compute its properties — but it never told a student whether the
 * structure they drew was the one they were asked for. This module supplies
 * the missing piece: a stable identity for a `Molecule` that can be compared
 * to another, with a result specific enough to teach from ("same formula,
 * different connectivity" is a different mistake from "different formula").
 *
 * OpenChemLib does the hard part. It is already the app's chemistry engine for
 * stereochemistry (see engine/stereo.ts) and SMILES import, so the canonical
 * comparison here uses the same molfile bridge those features trust. The two
 * ID codes are canonizer outputs, not strings meant for display:
 *
 *  - `NOSTEREO` ignores wedges/dashes and double-bond geometry, so it answers
 *    "is the connectivity the same?" (constitutional isomers compare equal).
 *  - `NORMAL` includes stereochemistry, so it answers "is the 3D arrangement
 *    the same?" once connectivity already matched.
 *
 * Ordering the two checks gives the feedback ladder the dialog relies on:
 * formula -> connectivity -> stereochemistry.
 */

export interface StructureIdentity {
  /** Display formula, including implicit hydrogens and abbreviated groups. */
  formula: string;
  /** Canonical connectivity-only identity (stereo-insensitive). */
  constitution: string;
  /** Canonical identity including stereochemistry. */
  stereo: string;
}

export type StructureCompareUnavailableReason =
  /** Nothing is drawn (or the target resolved to an empty structure). */
  | "empty"
  /** Ph/OMe/Boc and friends are a single labelled vertex here, not a real
   *  substructure, so there is nothing to canonicalize. */
  | "abbreviated-group"
  /** A query/pseudo atom from structure search, not a molecule to check. */
  | "query-atom"
  /** Dative or haptic bonds aren't in the molfile OCL sees, so the structure
   *  it would compare is silently missing connectivity. */
  | "unsupported-bond"
  /** OpenChemLib refused the exported molfile. */
  | "parse-failed";

export type StructureCompareLevel =
  | "identical"
  | "stereo-differs"
  | "constitution-differs"
  | "formula-differs";

export interface FormulaDifference {
  element: string;
  drawn: number;
  target: number;
}

export interface StructureComparison {
  level: StructureCompareLevel;
  drawn: StructureIdentity;
  target: StructureIdentity;
  /** Only the differing elements, empty unless `level` is "formula-differs". */
  formulaDiff: FormulaDifference[];
}

export type CompareStructuresResult =
  | ({ status: "ok" } & StructureComparison)
  | {
      status: "unavailable";
      reason: StructureCompareUnavailableReason;
      /** Which side failed, so the dialog can name it. */
      side: "drawn" | "target";
    };

type IdentityResult =
  | { status: "ok"; identity: StructureIdentity }
  | { status: "unavailable"; reason: StructureCompareUnavailableReason };

/**
 * Marks the molfile's chiral flag as "absolute stereochemistry" before OCL
 * parses it.
 *
 * This is not cosmetic: MDL's counts-line chiral flag defaults to 0, which
 * means "relative/racemic", and OCL honours that by canonicalizing both
 * enantiomers of a wedge/dash structure to the same ID code. That is exactly
 * the wrong answer here — the editor's wedges describe one specific
 * enantiomer, the same way engine/stereo.ts reads them when it assigns R/S.
 * Setting the flag (field 5 of the counts line) makes the canonical identity
 * distinguish them.
 */
function withAbsoluteStereoFlag(molfile: string): string {
  const lines = molfile.split("\n");
  const counts = lines[3];
  if (counts && counts.length >= 15) {
    lines[3] = `${counts.slice(0, 12)}  1${counts.slice(15)}`;
  }
  return lines.join("\n");
}

/**
 * Canonicalizes one structure. Exported so callers can show a target's
 * identity (and its formula) before checking anything.
 */
export function computeStructureIdentity(mol: Molecule): IdentityResult {
  const atomIds = Object.keys(mol.atoms);
  if (atomIds.length === 0) return { status: "unavailable", reason: "empty" };

  for (const id of atomIds) {
    const atom = mol.atoms[id];
    if (atom.group || atom.groupFormula) {
      return { status: "unavailable", reason: "abbreviated-group" };
    }
    if (atom.queryProps) return { status: "unavailable", reason: "query-atom" };
  }
  if (Object.keys(mol.hapticBonds).length > 0) {
    return { status: "unavailable", reason: "unsupported-bond" };
  }
  if (Object.values(mol.bonds).some((bond) => bond.dative)) {
    return { status: "unavailable", reason: "unsupported-bond" };
  }

  let oclMol: OCLMolecule;
  try {
    oclMol = OCLMolecule.fromMolfile(withAbsoluteStereoFlag(exportMol(mol)));
  } catch {
    return { status: "unavailable", reason: "parse-failed" };
  }

  try {
    return {
      status: "ok",
      identity: {
        formula: computeFormula(mol),
        constitution: CanonizerUtil.getIDCode(oclMol, CanonizerUtil.NOSTEREO),
        stereo: CanonizerUtil.getIDCode(oclMol, CanonizerUtil.NORMAL),
      },
    };
  } catch {
    return { status: "unavailable", reason: "parse-failed" };
  }
}

/**
 * Compares a student's drawing with a target.
 *
 * `requireStereo` defaults to true because the check is meant for teaching:
 * a student who draws the right skeleton but the wrong wedge should be told
 * that, not congratulated. Callers that only care about connectivity can opt
 * out, in which case a stereo difference reports as identical.
 */
export function compareStructures(
  drawn: Molecule,
  target: Molecule,
  options: { requireStereo?: boolean } = {},
): CompareStructuresResult {
  const requireStereo = options.requireStereo ?? true;

  const drawnIdentity = computeStructureIdentity(drawn);
  if (drawnIdentity.status === "unavailable") {
    return { status: "unavailable", reason: drawnIdentity.reason, side: "drawn" };
  }
  const targetIdentity = computeStructureIdentity(target);
  if (targetIdentity.status === "unavailable") {
    return { status: "unavailable", reason: targetIdentity.reason, side: "target" };
  }

  const a = drawnIdentity.identity;
  const b = targetIdentity.identity;

  if (a.formula !== b.formula) {
    return {
      status: "ok",
      level: "formula-differs",
      drawn: a,
      target: b,
      formulaDiff: formulaDifference(a.formula, b.formula),
    };
  }

  if (a.constitution !== b.constitution) {
    return { status: "ok", level: "constitution-differs", drawn: a, target: b, formulaDiff: [] };
  }

  if (requireStereo && a.stereo !== b.stereo) {
    return { status: "ok", level: "stereo-differs", drawn: a, target: b, formulaDiff: [] };
  }

  return { status: "ok", level: "identical", drawn: a, target: b, formulaDiff: [] };
}

/**
 * Element-by-element difference between two formulas.
 *
 * Carbon and hydrogen first (the ones a student checks first), then the rest
 * alphabetically so the order is stable across renders.
 */
export function formulaDifference(drawnFormula: string, targetFormula: string): FormulaDifference[] {
  const drawn = parseSimpleFormula(drawnFormula);
  const target = parseSimpleFormula(targetFormula);
  const elements = new Set([...Object.keys(drawn), ...Object.keys(target)]);
  const order = (element: string) => (element === "C" ? 0 : element === "H" ? 1 : 2);
  return [...elements]
    .filter((element) => (drawn[element] ?? 0) !== (target[element] ?? 0))
    .sort((x, y) => order(x) - order(y) || x.localeCompare(y))
    .map((element) => ({
      element,
      drawn: drawn[element] ?? 0,
      target: target[element] ?? 0,
    }));
}
