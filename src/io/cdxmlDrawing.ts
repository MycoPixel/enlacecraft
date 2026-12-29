import type { Annotation, Molecule } from "../types/chemistry";
import { idsUsedByDocuments } from "../model/documentIds";
import { reserveIds } from "../model/id";
import { importProject } from "./project";
import { LIMITS } from "./validate";

/**
 * The app's own copy of a drawing, carried inside the CDXML it exports.
 *
 * CDXML cannot say a good part of what this app draws (lone pairs, label and
 * charge positions, arc arrows, tailed arrows, a generic base "B" that is not
 * boron...), so reopening our own .cdxml or .svg through the standard
 * elements lost things. The whole drawing therefore travels as well, in a
 * private attribute on the root element that other programs ignore.
 *
 * It is only trusted while the rest of the file is exactly as it was written.
 * A file edited elsewhere is read from its standard elements, so the edit is
 * not silently undone by the older copy.
 */
const DATA_ATTR = "EnlaceCraftDrawing";
const CHECK_ATTR = "EnlaceCraftCheck";
const OWN_ATTRS = new RegExp(` (?:${DATA_ATTR}|${CHECK_ATTR})="[^"]*"`, "g");

/** FNV-1a over the file without our attributes. Line endings and the outer
 * whitespace are ignored: saving on Windows or wrapping in an SVG changes
 * them without changing the drawing. */
function fingerprint(xml: string): string {
  const text = stripEmbeddedDrawing(xml).replace(/\r/g, "").trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}-${(hash >>> 0).toString(16)}`;
}

/** The same file without our copy: what another program is left reading. */
export function stripEmbeddedDrawing(xml: string): string {
  return xml.replace(OWN_ATTRS, "");
}

/** Adds the drawing to a finished CDXML document. `escape` is the writer's
 * own attribute escaping. */
export function embedDrawing(
  xml: string,
  molecule: Molecule,
  annotations: Annotation[],
  escape: (value: string) => string
): string {
  const data = escape(JSON.stringify({ molecule, annotations }));
  // An importer refuses files over maxFileChars (an SVG wraps this text in
  // its own drawing), so a huge copy must not push a file past it.
  if (data.length > LIMITS.maxFileChars / 4) return xml;
  return xml.replace("<CDXML ", () => `<CDXML ${DATA_ATTR}="${data}" ${CHECK_ATTR}="${fingerprint(xml)}" `);
}

/**
 * The drawing embedded in `text`, or null when there is none, the file has
 * changed since, or the data does not survive the project sanitizer (it is
 * as untrusted as the rest of the file).
 */
export function readEmbeddedDrawing(text: string, root: Element): { molecule: Molecule; annotations: Annotation[] } | null {
  const data = root.getAttribute(DATA_ATTR);
  if (!data || root.getAttribute(CHECK_ATTR) !== fingerprint(text)) return null;
  try {
    const { molecule, annotations } = JSON.parse(data) as { molecule?: unknown; annotations?: unknown };
    if (!molecule || !Array.isArray(annotations)) return null;
    const tab = {
      id: "embedded",
      title: "embedded",
      molecule,
      annotations: Object.fromEntries(annotations.map((a: { id?: unknown }) => [String(a?.id), a])),
      view: {},
    };
    const clean = importProject(JSON.stringify({ version: 2, activeTabId: tab.id, tabs: [tab] })).tabs[0];
    // The drawing keeps the ids it was saved with, so new ones must start
    // after them (see reserveIds).
    reserveIds(idsUsedByDocuments([clean]));
    return { molecule: clean.molecule, annotations: Object.values(clean.annotations) };
  } catch {
    return null;
  }
}
