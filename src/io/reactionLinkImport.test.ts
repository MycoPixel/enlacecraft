import { describe, expect, it } from "vitest";
import type { ReactionBuildInput } from "../engine/reactionBuilder";
import { encodeReactionToken } from "./reactionLink";
import { applyReactionLinkFromLocation, reactionBuildInputFromPayload } from "./reactionLinkImport";

const payload = {
  source: "Metabolica",
  reactants: [{ smiles: "OC(=O)CC(=O)C(=O)O" }, { smiles: "CC(=O)S*", label: "CoA" }],
  products: [{ smiles: "OC(=O)CC(O)(CC(=O)O)C(=O)O", coefficient: "2" }],
};

describe("applying a reaction link", () => {
  it("does nothing without a #reaction= fragment", () => {
    const calls: ReactionBuildInput[] = [];
    const outcome = applyReactionLinkFromLocation((i) => (calls.push(i), "id"), "#view=abc");
    expect(outcome).toEqual({ kind: "none" });
    expect(calls).toHaveLength(0);
  });

  it("builds the reaction with a forward arrow, coefficients and CoA labels", () => {
    const calls: ReactionBuildInput[] = [];
    const outcome = applyReactionLinkFromLocation(
      (i) => (calls.push(i), "scheme-1"),
      `#reaction=${encodeReactionToken(payload)}`
    );
    expect(outcome).toEqual({ kind: "built", reactants: 2, products: 1, source: "Metabolica" });
    const input = calls[0];
    expect(input.arrowVariant).toBe("forward");
    expect(input.products[0].coefficient).toBe("2");
    const wildcard = Object.values(input.reactants[1].molecule.atoms).filter((a) => a.group);
    expect(wildcard.map((a) => a.group)).toEqual(["CoA"]);
  });

  it("labels a bare * as R when the link gives no label", () => {
    const input = reactionBuildInputFromPayload({
      reactants: [{ smiles: "CC(=O)S*" }],
      products: [{ smiles: "CC(=O)O" }],
    });
    const groups = Object.values(input.reactants[0].molecule.atoms).map((a) => a.group).filter(Boolean);
    expect(groups).toEqual(["R"]);
  });

  it("reports an invalid link and an unreadable structure without building anything", () => {
    const calls: ReactionBuildInput[] = [];
    const build = (i: ReactionBuildInput) => (calls.push(i), "id");
    expect(applyReactionLinkFromLocation(build, "#reaction=%%%")).toEqual({ kind: "invalid" });
    const broken = encodeReactionToken({
      reactants: [{ smiles: "C1CC" }],
      products: [{ smiles: "CCO" }],
    });
    expect(applyReactionLinkFromLocation(build, `#reaction=${broken}`)).toEqual({
      kind: "structure",
      smiles: "C1CC",
    });
    expect(calls).toHaveLength(0);
  });
});

describe("labels survive the Reaction Builder", () => {
  it("keeps CoA on the wildcard atom once the row is on the canvas", async () => {
    const { useMoleculeStore } = await import("../store/useMoleculeStore");
    const input = reactionBuildInputFromPayload({
      reactants: [{ smiles: "CC(=O)S*", label: "CoA" }],
      products: [{ smiles: "S*", label: "CoA" }],
    });
    expect(useMoleculeStore.getState().buildReaction(input)).not.toBeNull();
    const groups = Object.values(useMoleculeStore.getState().molecule.atoms)
      .map((a) => a.group)
      .filter(Boolean);
    expect(groups).toEqual(["CoA", "CoA"]);
  });
});
