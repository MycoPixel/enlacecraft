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
  options: {
    width?: number;
    height?: number;
    id?: string;
    /** Draw a ring around this atom, e.g. the VSEPR panel's active centre. */
    highlightAtomId?: string | null;
    /** Draw electron-pair dots on one atom, e.g. the VSEPR panel's toggle. */
    lonePairs?: { atomId: string; pairs: number } | null;
  } = {},
): string | null {
  if (Object.keys(mol.atoms).length === 0) return null;
  if (Object.values(mol.atoms).some((atom) => atom.group || atom.queryProps)) return null;

  try {
    const svgId = options.id ?? "structure-preview";
    const ocl = OCLMolecule.fromMolfile(exportMol(mol, "preview"));
    const svg = ocl.toSVG(options.width ?? 420, options.height ?? 220, svgId, {
      autoCrop: true,
      autoCropMargin: 10,
      strokeWidth: 1.4,
      noImplicitAtomLabelColors: true,
      suppressChiralText: true,
      suppressCIPParity: true,
      // OpenChemLib's depiction of an unspecified/relative stereocentre adds
      // an enhanced-stereo tag ("&1", "or1") above the atom. The interactive
      // canvas doesn't show it, and it reads as a stray label in a teaching
      // preview, so suppress it while keeping the wedge/dash bonds.
      suppressESR: true,
      // OpenChemLib's default bond length leaves a small molecule as a
      // postage stamp in the panel; inflating it keeps labels readable
      // while autoCrop still fits a larger structure inside the box.
      maxAVBL: 52,
      inflateToMaxAVBL: true,
    });
    let result = svg;
    if (options.lonePairs && options.lonePairs.pairs > 0) {
      result = addLonePairs(
        result,
        svgId,
        mol,
        options.lonePairs.atomId,
        options.lonePairs.pairs,
      );
    }
    if (options.highlightAtomId) {
      result = addAtomHighlight(result, svgId, mol, options.highlightAtomId);
    }
    return result;
  } catch {
    return null;
  }
}

/**
 * Adds a visible ring around one atom.
 *
 * OpenChemLib emits an invisible circle per atom (`id="<svgId>:Atom:<n>"`)
 * carrying the atom's final drawing coordinates, but has no public
 * "highlight" option. Reusing that circle's cx/cy keeps the ring aligned
 * with whatever scale and crop autoCrop chose, without re-deriving the
 * depictor's transform. The ring is inserted after the depictor's <style>
 * block so it sits behind the bonds and labels.
 */
function addAtomHighlight(
  svg: string,
  svgId: string,
  mol: Molecule,
  atomId: string,
): string {
  const atomIndex = Object.keys(mol.atoms).indexOf(atomId);
  if (atomIndex < 0) return svg;

  const marker = `id="${svgId}:Atom:${atomIndex}"`;
  const markerAt = svg.indexOf(marker);
  if (markerAt < 0) return svg;

  const tagStart = svg.lastIndexOf("<circle", markerAt);
  const tagEnd = svg.indexOf("/>", markerAt);
  if (tagStart < 0 || tagEnd < 0) return svg;

  const tag = svg.slice(tagStart, tagEnd + 2);
  const cx = tag.match(/cx="([^"]+)"/)?.[1];
  const cy = tag.match(/cy="([^"]+)"/)?.[1];
  const styleEnd = svg.indexOf("</style>");
  if (!cx || !cy || styleEnd < 0) return svg;

  // Atom labels grow with the depictor's inflated bond length, so the ring
  // has to grow with them too; without any label text (a bare carbon
  // skeleton) a modest fixed radius is enough.
  const fontSizes = [...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  const radius = fontSizes.length ? Math.max(14, Math.max(...fontSizes) * 0.95) : 16;
  const insertAt = styleEnd + "</style>".length;
  const circle =
    `<circle class="structure-preview__atom-highlight" cx="${cx}" cy="${cy}" ` +
    `r="${radius.toFixed(1)}" />`;

  return `${svg.slice(0, insertAt)}\n  ${circle}${svg.slice(insertAt)}`;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Point {
  x: number;
  y: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared),
  );
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function distanceToBox(point: Point, box: Box): number {
  const dx = Math.max(box.left - point.x, 0, point.x - box.right);
  const dy = Math.max(box.top - point.y, 0, point.y - box.bottom);
  return Math.hypot(dx, dy);
}

/**
 * Adds electron-pair dots around one atom.
 *
 * OpenChemLib has no option for lone pairs in its SVG depictor, so the dots
 * are placed here using the depictor's own atom coordinates and existing
 * bond segments / label boxes as obstacles: candidate pair directions are
 * scored by how far their dots sit from bonds and atom labels, and the best
 * non-overlapping combination is chosen. Keeping the dots out of the label
 * text avoids the classic "lone pair printed over the H" look on groups like
 * -OH and -NH2.
 */
function addLonePairs(
  svg: string,
  svgId: string,
  mol: Molecule,
  atomId: string,
  pairs: number,
): string {
  const atomIds = Object.keys(mol.atoms);
  const atomIndex = atomIds.indexOf(atomId);
  if (atomIndex < 0 || pairs <= 0) return svg;

  const points = new Map<number, Point>();
  const atomRe = new RegExp(
    `<circle id="${escapeRegExp(svgId)}:Atom:(\\d+)"[^>]*?cx="([^"]+)" cy="([^"]+)"`,
    "g",
  );
  for (const match of svg.matchAll(atomRe)) {
    points.set(Number(match[1]), { x: Number(match[2]), y: Number(match[3]) });
  }
  const center = points.get(atomIndex);
  if (!center) return svg;

  const styleEnd = svg.indexOf("</style>");
  if (styleEnd < 0) return svg;

  const fontSizes = [...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  const maxFont = fontSizes.length ? Math.max(...fontSizes) : 31;
  const radius = Math.max(21, maxFont * 1.05);
  const pairHalf = Math.max(2.6, maxFont * 0.14);
  const dotRadius = Math.max(1.8, maxFont * 0.075);

  const boxes: Box[] = [];
  const textRe =
    /<text x="([^"]+)" y="([^"]+)"[^>]*?font-size="([^"]+)"[^>]*>([^<]*)<\/text>/g;
  for (const match of svg.matchAll(textRe)) {
    const x = Number(match[1]);
    const y = Number(match[2]);
    const fontSize = Number(match[3]);
    const content = match[4];
    if (!content || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    const width = Math.max(fontSize * 0.55, content.length * fontSize * 0.62);
    boxes.push({
      left: x,
      right: x + width,
      top: y - fontSize * 0.85,
      bottom: y + fontSize * 0.25,
    });
  }

  const neighbourPoints: Point[] = [];
  for (const bond of Object.values(mol.bonds)) {
    const otherId = bond.a1 === atomId ? bond.a2 : bond.a2 === atomId ? bond.a1 : null;
    if (!otherId) continue;
    const otherPoint = points.get(atomIds.indexOf(otherId));
    if (otherPoint) neighbourPoints.push(otherPoint);
  }

  const pairOffsets = (angleDeg: number): Point[] => {
    const angle = (angleDeg * Math.PI) / 180;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const px = -uy;
    const py = ux;
    return [-1, 1].map((side) => ({
      x: center.x + ux * radius + px * pairHalf * side,
      y: center.y + uy * radius + py * pairHalf * side,
    }));
  };

  const clearanceAt = (point: Point): number => {
    let best = Infinity;
    for (const box of boxes) best = Math.min(best, distanceToBox(point, box));
    for (const neighbour of neighbourPoints) {
      best = Math.min(best, distanceToSegment(point, center, neighbour));
    }
    return best;
  };

  const candidates = Array.from({ length: 36 }, (_, i) => {
    const angle = i * 10;
    const dots = pairOffsets(angle);
    const clearance = Math.min(...dots.map(clearanceAt));
    return { angle, dots, clearance };
  });

  const minSeparation = 60;
  const angularGap = (a: number, b: number): number => {
    const diff = Math.abs(a - b) % 360;
    return Math.min(diff, 360 - diff);
  };
  const pick = (start: number, chosen: typeof candidates, remaining: number): void => {
    if (remaining === 0) return;
    let best: (typeof candidates)[number] | null = null;
    let bestScore = -Infinity;
    for (let i = start; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (chosen.some((item) => angularGap(item.angle, candidate.angle) < minSeparation)) {
        continue;
      }
      if (candidate.clearance > bestScore) {
        bestScore = candidate.clearance;
        best = candidate;
      }
    }
    if (best) {
      chosen.push(best);
      pick(start, chosen, remaining - 1);
    }
  };

  // Search the best starting direction rather than greedily taking the single
  // best one: on a bent group like -OH the free side can hold two pairs, and
  // starting at the edge would push the second into the label.
  let bestSet: typeof candidates = [];
  let bestMin = -Infinity;
  for (const first of candidates) {
    const set = [first];
    pick(0, set, pairs - 1);
    if (set.length < pairs) continue;
    const minClearance = Math.min(...set.map((item) => item.clearance));
    if (minClearance > bestMin) {
      bestMin = minClearance;
      bestSet = set;
    }
  }
  if (bestSet.length === 0) {
    // Very crowded centres: fall back to a tidy fan so at least the pair
    // count is visible.
    bestSet = Array.from({ length: pairs }, (_, i) => {
      const angle = (i * 360) / pairs;
      return { angle, dots: pairOffsets(angle), clearance: 0 };
    });
  }

  const dotPoints = bestSet.flatMap((item) => item.dots);
  const dotMarkup = dotPoints
    .map(
      (dot) =>
        `<circle class="structure-preview__lone-pair" cx="${dot.x.toFixed(2)}" ` +
        `cy="${dot.y.toFixed(2)}" r="${dotRadius.toFixed(2)}" />`,
    )
    .join("\n  ");
  const insertAt = styleEnd + "</style>".length;
  let result = `${svg.slice(0, insertAt)}\n  ${dotMarkup}${svg.slice(insertAt)}`;

  // autoCrop ran before the dots existed, so a pair on the outer edge can
  // poke past the cropped viewBox. Grow the crop just enough to include the
  // dots (and a little breathing room) rather than letting them clip.
  const svgTag = result.match(/<svg[^>]*>/)?.[0];
  const viewBox = svgTag?.match(/viewBox="([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)"/);
  if (svgTag && viewBox) {
    const minX = Number(viewBox[1]);
    const minY = Number(viewBox[2]);
    const maxX = minX + Number(viewBox[3]);
    const maxY = minY + Number(viewBox[4]);
    const pad = dotRadius + 2;
    const left = Math.min(minX, ...dotPoints.map((dot) => dot.x - pad));
    const top = Math.min(minY, ...dotPoints.map((dot) => dot.y - pad));
    const right = Math.max(maxX, ...dotPoints.map((dot) => dot.x + pad));
    const bottom = Math.max(maxY, ...dotPoints.map((dot) => dot.y + pad));
    if (left !== minX || top !== minY || right !== maxX || bottom !== maxY) {
      const width = right - left;
      const height = bottom - top;
      const nextTag = svgTag
        .replace(/viewBox="[^"]+"/, `viewBox="${left.toFixed(2)} ${top.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)}"`)
        .replace(/width="[^"]+"/, `width="${width.toFixed(2)}px"`)
        .replace(/height="[^"]+"/, `height="${height.toFixed(2)}px"`);
      result = result.replace(svgTag, nextTag);
    }
  }

  return result;
}
