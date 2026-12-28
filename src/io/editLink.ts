/**
 * Open-in-editor links.
 *
 * `<app>/#edit=<token>` carries a whole drawing — atoms, bonds, lone pairs,
 * charges, curved arrows, text — and opens it in the editor in a new tab, so
 * it can be changed. The token is the same as the one after `#view=` (see
 * shareLink.ts), and is just as untrusted: decodeShareProject runs it through
 * the project sanitizer. Like the other links it lives in the URL fragment,
 * so it is never sent to a server.
 */
import { decodeShareProject, ShareLinkError } from "./shareLink";
import type { ProjectFile } from "./project";

export const EDIT_HASH_KEY = "edit";

/** The token after `#edit=`, or null when the URL is not an edit link. */
export function readEditTokenFromLocation(hash?: string): string | null {
  const raw = hash ?? (typeof window === "undefined" ? "" : window.location.hash);
  const normalized = raw.startsWith("#") ? raw.slice(1) : raw;
  const prefix = `${EDIT_HASH_KEY}=`;
  if (!normalized.startsWith(prefix)) return null;
  return normalized.slice(prefix.length) || null;
}

export type EditLinkOutcome =
  | { kind: "none" }
  | { kind: "opened"; title: string }
  | { kind: "invalid" }
  | { kind: "too-large" }
  | { kind: "unsupported" };

/**
 * Applies a `#edit=` link, if the page was opened with one. The fragment is
 * removed straight away so a reload doesn't open the drawing twice.
 */
export async function applyEditLinkFromLocation(
  open: (project: ProjectFile) => void,
  hash?: string
): Promise<EditLinkOutcome> {
  const token = readEditTokenFromLocation(hash);
  if (!token) return { kind: "none" };
  if (typeof window !== "undefined" && hash === undefined) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  try {
    const project = await decodeShareProject(token);
    open(project);
    return { kind: "opened", title: project.tabs[0]?.title ?? "" };
  } catch (err) {
    if (err instanceof ShareLinkError && err.code === "too-large") return { kind: "too-large" };
    if (err instanceof ShareLinkError && err.code === "unsupported") return { kind: "unsupported" };
    return { kind: "invalid" };
  }
}
