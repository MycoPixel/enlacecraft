import type { Molecule } from "../types/chemistry";
import type { ReactionBuildInput, ReactionComponent } from "../engine/reactionBuilder";
import { importSmiles } from "./smilesImport";
import {
  ReactionLinkError,
  decodeReactionToken,
  readReactionTokenFromLocation,
  type ReactionLinkComponent,
  type ReactionLinkPayload,
} from "./reactionLink";

/** Placeholder label OpenChemLib's import gives a `*` atom. */
const WILDCARD_GROUP = "A";

/** Thrown when one structure of a link can't be read, so the message can say which. */
export class ReactionLinkStructureError extends Error {
  readonly smiles: string;

  constructor(smiles: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "ReactionLinkStructureError";
    this.smiles = smiles;
  }
}

/** Gives the `*` atoms of an imported structure the text the link asked for
 * ("CoA", "ACP"), instead of OpenChemLib's generic "A". Placeholder labels
 * carry no formula, so they never change the computed formula or weight. */
function labelWildcards(molecule: Molecule, label: string | undefined): Molecule {
  const text = label ?? "R";
  const atoms: Molecule["atoms"] = {};
  for (const [id, atom] of Object.entries(molecule.atoms)) {
    atoms[id] = atom.group === WILDCARD_GROUP ? { ...atom, group: text } : atom;
  }
  return { ...molecule, atoms };
}

function resolveComponent(component: ReactionLinkComponent): ReactionComponent {
  let molecule: Molecule;
  try {
    molecule = importSmiles(component.smiles).molecule;
  } catch (err) {
    throw new ReactionLinkStructureError(component.smiles, err);
  }
  if (component.smiles.includes("*")) molecule = labelWildcards(molecule, component.label);
  return { molecule, ...(component.coefficient ? { coefficient: component.coefficient } : {}) };
}

/** Turns a validated link into the input the Reaction Builder already takes. */
export function reactionBuildInputFromPayload(payload: ReactionLinkPayload): ReactionBuildInput {
  return {
    reactants: payload.reactants.map(resolveComponent),
    products: payload.products.map(resolveComponent),
    arrowVariant: "forward",
  };
}

export type ReactionLinkOutcome =
  | { kind: "none" }
  | { kind: "built"; reactants: number; products: number; source?: string }
  | { kind: "invalid" }
  | { kind: "too-large" }
  | { kind: "structure"; smiles: string };

/**
 * Applies a `#reaction=` link, if the page was opened with one.
 *
 * `build` is the store's buildReaction; it places the row clear of whatever is
 * already drawn, so opening a link never overwrites a restored session. The
 * fragment is removed afterwards so a reload doesn't add the reaction twice.
 */
export function applyReactionLinkFromLocation(
  build: (input: ReactionBuildInput) => string | null,
  hash?: string
): ReactionLinkOutcome {
  const token = readReactionTokenFromLocation(hash);
  if (!token) return { kind: "none" };
  if (typeof window !== "undefined" && hash === undefined) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  try {
    const payload = decodeReactionToken(token);
    const id = build(reactionBuildInputFromPayload(payload));
    if (!id) return { kind: "invalid" };
    return {
      kind: "built",
      reactants: payload.reactants.length,
      products: payload.products.length,
      ...(payload.source ? { source: payload.source } : {}),
    };
  } catch (err) {
    if (err instanceof ReactionLinkStructureError) return { kind: "structure", smiles: err.smiles };
    if (err instanceof ReactionLinkError && err.code === "too-large") return { kind: "too-large" };
    return { kind: "invalid" };
  }
}
