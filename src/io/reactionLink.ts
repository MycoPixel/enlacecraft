/**
 * Open-a-reaction links.
 *
 * Another page (Metabolica, an ELN, a course site) can hand EnlaceCraft a
 * one-step reaction by linking to `<app>/#reaction=<token>`. The token is the
 * URL-safe base64 of a small JSON document listing the reactants and products
 * as SMILES, so the whole thing lives in the URL *fragment*: it is never sent
 * to a server, needs no backend and no postMessage handshake, and works from
 * a plain `<a href>`.
 *
 *   { "v": 1, "source": "Metabolica",
 *     "reactants": [{ "s": "OC(=O)CC(=O)C(=O)O" }, { "s": "CC(=O)S*", "l": "CoA", "c": "2" }],
 *     "products":  [{ "s": "..." }] }
 *
 *   s = SMILES (required)   c = stoichiometric coefficient   l = label for a `*` atom
 *
 * A link is untrusted input: anyone can craft one. This module therefore only
 * accepts a closed shape with hard limits, and the structures themselves still
 * go through importSmiles (OpenChemLib), exactly like text pasted by hand.
 */

export const REACTION_HASH_KEY = "reaction";
export const REACTION_LINK_VERSION = 1;

export const REACTION_LINK_LIMITS = {
  /** Per side of the arrow. */
  maxComponents: 8,
  maxSmilesChars: 2_000,
  maxTokenChars: 24_000,
} as const;

export interface ReactionLinkComponent {
  smiles: string;
  /** Free text such as "2" or "1/2", drawn before the structure. */
  coefficient?: string;
  /** Text shown for a `*` (wildcard) atom, e.g. "CoA" or "ACP". */
  label?: string;
}

export interface ReactionLinkPayload {
  /** Who made the link; only used for the status line. */
  source?: string;
  reactants: ReactionLinkComponent[];
  products: ReactionLinkComponent[];
}

export type ReactionLinkErrorCode = "too-large" | "invalid";

export class ReactionLinkError extends Error {
  readonly code: ReactionLinkErrorCode;

  constructor(code: ReactionLinkErrorCode, message: string) {
    super(message);
    this.name = "ReactionLinkError";
    this.code = code;
  }
}

// Same alphabet importSmiles accepts; keeps control characters and markup out
// before anything reaches a parser.
const SMILES_PATTERN = /^[A-Za-z0-9@+\-[\]()=#$%/.\\*:]+$/;
const COEFFICIENT_PATTERN = /^\d{1,3}(\/\d{1,3})?$/;
const LABEL_PATTERN = /^[\p{L}\p{N}'′+\-−(),.]{1,12}$/u;
const SOURCE_PATTERN = /^[\p{L}\p{N} ._-]{1,32}$/u;

function bad(message: string): never {
  throw new ReactionLinkError("invalid", message);
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) bad("Invalid reaction data");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    return bad("Invalid reaction data");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function validateComponent(raw: unknown, side: string): ReactionLinkComponent {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) bad(`A ${side} is not an object`);
  const entry = raw as Record<string, unknown>;
  const s = entry.s;
  if (typeof s !== "string" || s.length === 0 || s.length > REACTION_LINK_LIMITS.maxSmilesChars) {
    bad(`A ${side} has no usable SMILES`);
  }
  if (!SMILES_PATTERN.test(s)) bad(`A ${side} SMILES has unsupported characters`);
  const out: ReactionLinkComponent = { smiles: s };
  if (entry.c !== undefined) {
    if (typeof entry.c !== "string" || !COEFFICIENT_PATTERN.test(entry.c)) bad("Invalid coefficient");
    out.coefficient = entry.c;
  }
  if (entry.l !== undefined) {
    if (typeof entry.l !== "string" || !LABEL_PATTERN.test(entry.l)) bad("Invalid group label");
    out.label = entry.l;
  }
  return out;
}

function validateSide(raw: unknown, side: string): ReactionLinkComponent[] {
  if (!Array.isArray(raw)) bad(`The ${side} list is missing`);
  if (raw.length === 0) bad(`The reaction has no ${side}s`);
  if (raw.length > REACTION_LINK_LIMITS.maxComponents) bad(`Too many ${side}s`);
  return raw.map((item) => validateComponent(item, side));
}

/** Checks an already-parsed document and returns a clean copy. */
export function validateReactionPayload(raw: unknown): ReactionLinkPayload {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) bad("Invalid reaction data");
  const doc = raw as Record<string, unknown>;
  if (doc.v !== REACTION_LINK_VERSION) bad("Unsupported reaction link version");
  const payload: ReactionLinkPayload = {
    reactants: validateSide(doc.reactants, "reactant"),
    products: validateSide(doc.products, "product"),
  };
  if (doc.source !== undefined) {
    if (typeof doc.source !== "string" || !SOURCE_PATTERN.test(doc.source)) bad("Invalid source name");
    payload.source = doc.source;
  }
  return payload;
}

function toWire(c: ReactionLinkComponent) {
  return {
    s: c.smiles,
    ...(c.coefficient ? { c: c.coefficient } : {}),
    ...(c.label ? { l: c.label } : {}),
  };
}

/** Validates, then serializes a reaction into the fragment token. */
export function encodeReactionToken(payload: ReactionLinkPayload): string {
  const wire = {
    v: REACTION_LINK_VERSION,
    ...(payload.source ? { source: payload.source } : {}),
    reactants: payload.reactants.map(toWire),
    products: payload.products.map(toWire),
  };
  validateReactionPayload(wire);
  const token = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(wire)));
  if (token.length > REACTION_LINK_LIMITS.maxTokenChars) {
    throw new ReactionLinkError("too-large", "Reaction link is too large");
  }
  return token;
}

/** Decodes and validates a token. Throws ReactionLinkError for anything else. */
export function decodeReactionToken(token: string): ReactionLinkPayload {
  if (token.length === 0) bad("Empty reaction link");
  if (token.length > REACTION_LINK_LIMITS.maxTokenChars) {
    throw new ReactionLinkError("too-large", "Reaction link is too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(base64UrlToBytes(token)));
  } catch (err) {
    if (err instanceof ReactionLinkError) throw err;
    return bad("Invalid reaction data");
  }
  return validateReactionPayload(parsed);
}

/** The token after `#reaction=`, or null when the URL is not a reaction link. */
export function readReactionTokenFromLocation(hash?: string): string | null {
  const raw = hash ?? (typeof window === "undefined" ? "" : window.location.hash);
  if (!raw) return null;
  const normalized = raw.startsWith("#") ? raw.slice(1) : raw;
  const prefix = `${REACTION_HASH_KEY}=`;
  if (!normalized.startsWith(prefix)) return null;
  const token = normalized.slice(prefix.length);
  return token.length > 0 ? token : null;
}
