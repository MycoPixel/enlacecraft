import { Molecule as OCLMolecule } from "openchemlib";
import type { Molecule } from "../types/chemistry";
import { exportMol } from "./molfile";

/**
 * A standalone SVG depiction of a molecule, for read-only previews such as
 * the acid–base panel's "structure at this pH".
 *
 * The editor's own canvas is store-driven and interactive, so it can't be
 * pointed at a temporary molecule without replacing what the person is
 * drawing. OpenChemLib already ships a depictor, and `exportMol` is a
 * lossless-enough bridge: it carries the coordinates, bond orders, charges
 * and isotopes that the depiction needs, while OpenChemLib fills in the
 * implicit hydrogens from valence.
 *
 * Returns null for drawings the molfile bridge can't represent faithfully:
 * abbreviated groups, query atoms, or anything OpenChemLib rejects. The
 * caller shows a short note instead of an approximate picture.
 *
 * The returned markup is generated locally from the drawing's own atom and
 * bond data; it does not contain user-authored HTML.
 */
export function moleculeToSvg(
  mol: Molecule,
  options: { width?: number; height?: number; id?: string } = {},
): string | null {
  if (Object.keys(mol.atoms).length === 0) return null;
  if (Object.values(mol.atoms).some((atom) => atom.group || atom.queryProps)) return null;

  try {
    const ocl = OCLMolecule.fromMolfile(exportMol(mol, "preview"));
    return ocl.toSVG(options.width ?? 420, options.height ?? 220, options.id ?? "structure-preview", {
      autoCrop: true,
      autoCropMargin: 10,
      strokeWidth: 1.4,
      noImplicitAtomLabelColors: true,
      suppressChiralText: true,
      suppressCIPParity: true,
      // OpenChemLib's default bond length leaves a small molecule as a
      // postage stamp in the panel; inflating it keeps labels readable
      // while autoCrop still fits a larger structure inside the box.
      maxAVBL: 52,
      inflateToMaxAVBL: true,
    });
  } catch {
    return null;
  }
}
