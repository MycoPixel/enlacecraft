import { describe, expect, it } from "vitest";
import {
  REACTION_LINK_LIMITS,
  ReactionLinkError,
  decodeReactionToken,
  encodeReactionToken,
  readReactionTokenFromLocation,
  validateReactionPayload,
} from "./reactionLink";

const sample = {
  source: "Metabolica",
  reactants: [{ smiles: "OC(=O)CC(=O)C(=O)O" }, { smiles: "CC(=O)S*", label: "CoA", coefficient: "2" }],
  products: [{ smiles: "OC(=O)CC(O)(CC(=O)O)C(=O)O" }],
};

function token(doc: unknown): string {
  return btoa(JSON.stringify(doc)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("reaction links", () => {
  it("round-trips a reaction through the token", () => {
    expect(decodeReactionToken(encodeReactionToken(sample))).toEqual(sample);
  });

  it("reads the token only from a #reaction= fragment", () => {
    expect(readReactionTokenFromLocation("#reaction=abc")).toBe("abc");
    expect(readReactionTokenFromLocation("reaction=abc")).toBe("abc");
    expect(readReactionTokenFromLocation("#view=abc")).toBeNull();
    expect(readReactionTokenFromLocation("#reaction=")).toBeNull();
    expect(readReactionTokenFromLocation("")).toBeNull();
  });

  it("rejects data that is not base64url or not JSON", () => {
    expect(() => decodeReactionToken("not base64!")).toThrow(ReactionLinkError);
    expect(() => decodeReactionToken("e30")).toThrow(ReactionLinkError); // {}
    expect(() => decodeReactionToken(token("text"))).toThrow(ReactionLinkError);
    expect(() => decodeReactionToken(token([]))).toThrow(ReactionLinkError);
  });

  it("rejects an unknown version and empty or oversized sides", () => {
    const wire = { v: 1, reactants: [{ s: "CCO" }], products: [{ s: "CC=O" }] };
    expect(() => validateReactionPayload({ ...wire, v: 2 })).toThrow(ReactionLinkError);
    expect(() => validateReactionPayload({ ...wire, reactants: [] })).toThrow(ReactionLinkError);
    expect(() => validateReactionPayload({ ...wire, products: undefined })).toThrow(ReactionLinkError);
    const many = Array.from({ length: REACTION_LINK_LIMITS.maxComponents + 1 }, () => ({ s: "C" }));
    expect(() => validateReactionPayload({ ...wire, reactants: many })).toThrow(ReactionLinkError);
  });

  it("rejects hostile SMILES, coefficients, labels and source names", () => {
    const base = { v: 1, reactants: [{ s: "CCO" }], products: [{ s: "CC=O" }] };
    const withReactant = (extra: Record<string, unknown>) => ({ ...base, reactants: [{ s: "CCO", ...extra }] });
    expect(() => validateReactionPayload({ ...base, reactants: [{ s: "<img src=x onerror=1>" }] })).toThrow();
    expect(() => validateReactionPayload({ ...base, reactants: [{ s: "C".repeat(2001) }] })).toThrow();
    expect(() => validateReactionPayload({ ...base, reactants: [{ s: 5 }] })).toThrow();
    expect(() => validateReactionPayload(withReactant({ c: "2x" }))).toThrow();
    expect(() => validateReactionPayload(withReactant({ c: 2 }))).toThrow();
    expect(() => validateReactionPayload(withReactant({ l: "<b>CoA</b>" }))).toThrow();
    expect(() => validateReactionPayload(withReactant({ l: "ThisLabelIsFarTooLong" }))).toThrow();
    expect(() => validateReactionPayload({ ...base, source: "<script>" })).toThrow();
  });

  it("accepts labels such as the ones glycogen needs, and still rejects markup", () => {
    const base = { v: 1, reactants: [{ s: "CCO" }], products: [{ s: "CC=O" }] };
    for (const l of ["(n)", "(n+1)", "(n−1)", "α-1,4", "CoA", "Glycogenin"]) {
      expect(() => validateReactionPayload({ ...base, reactants: [{ s: "CCO", l }] })).not.toThrow();
    }
    for (const l of ["<b>", "a b", "x;y", "a\nb"]) {
      expect(() => validateReactionPayload({ ...base, reactants: [{ s: "CCO", l }] })).toThrow();
    }
  });

  it("ignores unknown extra fields instead of carrying them along", () => {
    const clean = validateReactionPayload({
      v: 1,
      evil: "x",
      reactants: [{ s: "CCO", extra: "y" }],
      products: [{ s: "CC=O" }],
    });
    expect(clean).toEqual({ reactants: [{ smiles: "CCO" }], products: [{ smiles: "CC=O" }] });
  });

  it("refuses an oversized token before decoding it", () => {
    try {
      decodeReactionToken("A".repeat(REACTION_LINK_LIMITS.maxTokenChars + 1));
      throw new Error("should have thrown");
    } catch (err) {
      expect((err as ReactionLinkError).code).toBe("too-large");
    }
  });
});
