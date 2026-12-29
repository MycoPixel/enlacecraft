import type { Annotation, Molecule } from "../types/chemistry";

/**
 * Every id a set of project documents already occupies: atoms, bonds, haptics,
 * ring displays and annotations across all tabs.
 *
 * Collected purely to feed reserveIds - see its doc comment for why a restore
 * has to do this. Iterating documents rather than just the active one because
 * a background tab's atoms get switched into and then added to.
 */
export function idsUsedByDocuments(
  tabs: { molecule: Molecule; annotations: Record<string, Annotation> }[],
): string[] {
  const ids: string[] = [];
  for (const tb of tabs) {
    ids.push(...Object.keys(tb.molecule.atoms));
    ids.push(...Object.keys(tb.molecule.bonds));
    ids.push(...Object.keys(tb.molecule.hapticBonds));
    ids.push(...Object.keys(tb.molecule.aromaticRingDisplays));
    // Scheme/step ids are minted by nextId() too, and their arrow references
    // are annotation ids that may be stale; reserve every one so a restored
    // document can't mint a colliding id later.
    for (const scheme of tb.molecule.schemes ?? []) {
      ids.push(scheme.id);
      for (const step of scheme.steps) {
        ids.push(step.id);
        ids.push(...step.arrowIds);
      }
    }
    for (const cycle of tb.molecule.cycles ?? []) {
      ids.push(cycle.id);
      for (const side of cycle.sides ?? []) ids.push(side.id);
      for (const node of cycle.nodes) ids.push(...node);
    }
    // Values, not keys. Annotation records are keyed by the annotation's own
    // id and both come from nextId(), so the keys would work too - but reading
    // the id off the value keeps this correct if the keying ever diverges,
    // and reserveIds ignores anything non-numeric anyway.
    ids.push(...Object.values(tb.annotations).map((a) => a.id));
  }
  return ids;
}
