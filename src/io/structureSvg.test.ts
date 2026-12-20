import { describe, expect, test } from "vitest";
import { importSmiles } from "./smilesImport";
import { moleculeToSvg } from "./structureSvg";
import type { Molecule } from "../types/chemistry";

const molecule = (smiles: string) => importSmiles(smiles).molecule;

describe("moleculeToSvg", () => {
  test("draws a normal structure", () => {
    const svg = moleculeToSvg(molecule("NCC(=O)O"));
    expect(svg).toContain("<svg");
    expect(svg).toContain("</svg>");
    expect(svg).toContain("N");
    expect(svg).toContain("O");
  });

  test("keeps enhanced-stereo labels out of the preview", () => {
    // A wedge/dash bond without an absolute chiral flag makes OCL tag the
    // stereocentre with "&1"; the preview should show the bond, not the tag.
    const svg = moleculeToSvg(molecule("N[C@@H](CCCNC(=N)N)C(=O)O"));
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("&amp;1");
    expect(svg).not.toContain("&1");
  });

  test("returns null for an empty drawing", () => {
    const empty = { atoms: {}, bonds: {}, hapticBonds: {} } as unknown as Molecule;
    expect(moleculeToSvg(empty)).toBeNull();
  });

  test("rings the requested atom at the depictor's own coordinates", () => {
    const mol = molecule("NCC(=O)O");
    const atomId = Object.keys(mol.atoms)[1];
    const svg = moleculeToSvg(mol, { highlightAtomId: atomId });
    expect(svg).toContain("structure-preview__atom-highlight");

    const event = svg!.match(
      /<circle id="structure-preview:Atom:1"[^>]*cx="([^"]+)" cy="([^"]+)"/,
    );
    expect(event).not.toBeNull();
    expect(svg).toContain(`cx="${event![1]}" cy="${event![2]}"`);
  });

  test("adds no ring for an unknown highlight id", () => {
    const svg = moleculeToSvg(molecule("NCC(=O)O"), { highlightAtomId: "missing" });
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("structure-preview__atom-highlight");
  });

  test("draws electron-pair dots for the requested atom", () => {
    const mol = molecule("O");
    const atomId = Object.keys(mol.atoms)[0];
    const svg = moleculeToSvg(mol, { lonePairs: { atomId, pairs: 2 } });
    expect(svg).not.toBeNull();
    // Two lone pairs are four dots.
    expect(svg!.match(/class="structure-preview__lone-pair"/g)).toHaveLength(4);
    // The dots sit near the depictor's own atom coordinates, not at 0,0,
    // and the viewBox grows so outer-edge pairs are not clipped.
    const viewBox = svg!.match(/viewBox="([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)"/);
    expect(viewBox).not.toBeNull();
    const [minX, minY, width, height] = viewBox!.slice(1).map(Number);
    const coords = [
      ...svg!.matchAll(/class="structure-preview__lone-pair" cx="([\d.-]+)" cy="([\d.-]+)"/g),
    ];
    expect(
      coords.every(
        (m) =>
          Number(m[1]) > minX &&
          Number(m[1]) < minX + width &&
          Number(m[2]) > minY &&
          Number(m[2]) < minY + height,
      ),
    ).toBe(true);

    expect(
      moleculeToSvg(mol, { lonePairs: { atomId, pairs: 0 } })?.match(
        /structure-preview__lone-pair/g,
      ),
    ).toBeNull();
    expect(
      moleculeToSvg(mol, { lonePairs: { atomId: "missing", pairs: 2 } })?.match(
        /structure-preview__lone-pair/g,
      ),
    ).toBeNull();
  });

  test("returns null when an abbreviated group or query atom is present", () => {
    const mol = molecule("CC");
    const atomId = Object.keys(mol.atoms)[0];
    const grouped: Molecule = {
      ...mol,
      atoms: { ...mol.atoms, [atomId]: { ...mol.atoms[atomId], group: "Ph" } },
    };
    expect(moleculeToSvg(grouped)).toBeNull();

    const query: Molecule = {
      ...mol,
      atoms: {
        ...mol.atoms,
        [atomId]: { ...mol.atoms[atomId], queryProps: { element: "C N O" } },
      },
    };
    expect(moleculeToSvg(query)).toBeNull();
  });
});
