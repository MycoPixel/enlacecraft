/**
 * Core domain types for the molecule editor.
 * Keeping these separate from React/UI code means the chemical model
 * can be reused, tested, or ported (e.g. to a Node script) independently.
 */

/** Every element symbol the app can place on an atom — the full periodic
 * table (1-118). See model/constants.ts's PERIODIC_TABLE for names,
 * weights, and grid layout, ATOMIC_WEIGHT/ELEMENT_COLOR (always defined
 * for every element here) and VALENCE (deliberately only defined for the
 * subset organic/general chemistry actually assigns a fixed valence to —
 * see VALENCE's doc comment). */
export type Element =
  | "H" | "He"
  | "Li" | "Be" | "B" | "C" | "N" | "O" | "F" | "Ne"
  | "Na" | "Mg" | "Al" | "Si" | "P" | "S" | "Cl" | "Ar"
  | "K" | "Ca" | "Sc" | "Ti" | "V" | "Cr" | "Mn" | "Fe" | "Co" | "Ni" | "Cu" | "Zn" | "Ga" | "Ge" | "As" | "Se" | "Br" | "Kr"
  | "Rb" | "Sr" | "Y" | "Zr" | "Nb" | "Mo" | "Tc" | "Ru" | "Rh" | "Pd" | "Ag" | "Cd" | "In" | "Sn" | "Sb" | "Te" | "I" | "Xe"
  | "Cs" | "Ba"
  | "La" | "Ce" | "Pr" | "Nd" | "Pm" | "Sm" | "Eu" | "Gd" | "Tb" | "Dy" | "Ho" | "Er" | "Tm" | "Yb" | "Lu"
  | "Hf" | "Ta" | "W" | "Re" | "Os" | "Ir" | "Pt" | "Au" | "Hg" | "Tl" | "Pb" | "Bi" | "Po" | "At" | "Rn"
  | "Fr" | "Ra"
  | "Ac" | "Th" | "Pa" | "U" | "Np" | "Pu" | "Am" | "Cm" | "Bk" | "Cf" | "Es" | "Fm" | "Md" | "No" | "Lr"
  | "Rf" | "Db" | "Sg" | "Bh" | "Hs" | "Mt" | "Ds" | "Rg" | "Cn" | "Nh" | "Fl" | "Mc" | "Lv" | "Ts" | "Og";

export type BondOrder = 1 | 2 | 3;

export type BondStereo = "none" | "wedge" | "dash" | "wavy" | "bold" | "boldHash" | "dashed" | "boldDouble" | "dashedDouble" | "hollowWedge";

export interface Atom {
  id: string;
  x: number;
  y: number;
  element: Element;
  charge: number;
  chargeOffsetX?: number;
  chargeOffsetY?: number;
  /**
   * Number of lone-pair dot-pairs shown around the atom (0-4), cycled by
   * the lone-pair tool. Purely a visual annotation for mechanism/structure
   * clarity — it does not feed into implicit-hydrogen or valence math,
   * which is still driven by element + charge + bond orders as before, so
   * marking lone pairs can never change the computed formula/MW/H-count.
   */
  lonePairs?: number;
  /**
   * Per-pair position override, local to the atom (index-aligned with
   * `lonePairs` — entry i is pair i). A pair with no entry (or `null`)
   * uses the automatically computed placement from
   * model/lonePairs.ts's defaultLonePairPosition, which finds the open
   * angular gap between this atom's bonds and re-adjusts on every render
   * as the molecule changes around it. Dragging a pair in AtomView sets
   * its entry here, pinning it in place (and giving up that
   * auto-adjustment) — this is what lets each pair be moved and rotated
   * independently, rather than the whole group sharing one offset the
   * way charge/radical annotations do.
   */
  lonePairOffsets?: ({ x: number; y: number } | null)[];
  /**
   * Whether a single unpaired-electron dot is shown (radical center),
   * toggled by the radical tool. Same purely-visual status as lonePairs.
   */
  radical?: boolean;
  radicalOffsetX?: number;
  radicalOffsetY?: number;
  /**
   * Abbreviated-group id (see ABBREVIATED_GROUPS), when this vertex is a
   * shorthand substituent ("Ph", "Boc", ...) rather than a real element.
   * `element` is still set (to "C") as a bonding-model placeholder — it's
   * `group` that actually drives the label, formula/MW contribution, and
   * skips implicit-H math entirely (see model/valence.ts).
   */
  group?: string;
  /**
   * Only set when `group` was typed in free-hand (via the atom label
   * editor / model/atomLabelParser.ts) rather than picked from the fixed
   * ABBREVIATED_GROUPS registry — e.g. typing "COOH" or "CF3" directly
   * onto an atom. Holds the same flat "symbol then optional count" shape
   * ABBREVIATED_GROUPS.formula uses, letting computeFormula/
   * computeMolecularWeight count it exactly like a registry group without
   * needing a matching registry entry.
   *
   * `group` set with `groupFormula` absent (and no registry match either)
   * means the typed text wasn't a recognized chemical formula — a
   * generic placeholder label like "R", "R'", "R1", or "X" — which
   * contributes nothing to formula/MW (same as an unmatched registry id
   * always has) and is what the info popup's placeholder-label warning
   * checks for (see valence.ts's isPlaceholderLabel).
   */
  groupFormula?: string;
  /** Mass number (e.g. 2 for deuterium, 13 for carbon-13) when this atom is
   * isotope-labeled; absent means the standard/most-abundant isotope. Purely
   * label + MW — see model/valence.ts and STANDARD_MASS_NUMBER. */
  isotope?: number;
  /**
   * A manually-assigned R/S descriptor shown next to the atom. This is a
   * label the user asserts, not a computed CIP assignment — actually
   * deriving R/S from geometry requires full CIP priority rules (recursive
   * substituent comparison, duplicate-atom handling for double/aromatic
   * bonds, etc.), which is a substantial undertaking on its own and too
   * easy to get subtly wrong in ways that would silently mislabel a
   * structure. Letting the user assert the label directly (as many
   * teaching-oriented drawing tools do) is the honest scope here.
   */
  stereoLabel?: "R" | "S";
  stereoLabelOffsetX?: number;
  stereoLabelOffsetY?: number;
  /**
   * Emphasis color for this atom (e.g. to call out which atom a mechanism
   * step acts on), set via the highlight tool — a hex string like
   * "#ffcc00", or absent for no highlight. Purely visual, same status as
   * lonePairs/radical: never touches formula/MW/valence math, and (unlike
   * those) never renders into any export format (molfile/SMILES/CDXML),
   * since none of them have a portable way to carry a free-form
   * highlight color — it's for on-screen emphasis in this app only.
   */
  highlightColor?: string;
  /**
   * Reaction atom-mapping number (the same integer on a reactant atom and
   * the product atom it becomes, e.g. tracking which carbon ends up
   * where across an arrow) — set via the "map-number" tool. Purely a
   * label for the person reading the scheme: like highlightColor, this
   * never affects formula/MW/valence math and never round-trips through
   * any export format, since none of molfile/SMILES/CDXML's own
   * atom-mapping conventions are wired up on the read or write side here.
   */
  mapNumber?: number;
  mapNumberOffsetX?: number;
  mapNumberOffsetY?: number;
  /**
   * Suppresses the over-valent warning on this one atom — set via the
   * context menu for cases that are deliberately "wrong" by normal
   * valence rules, like a 5-bonded transition-state carbon. Unlike
   * highlightColor/mapNumber this ISN'T purely cosmetic: molecules
   * containing any such atom are treated as not well-defined enough for
   * PubChem/IUPAC naming, the NMR predictor, or the 3D viewer to trust —
   * see hasIgnoredValenceAtoms's doc comment in model/valence.ts, which
   * every one of those three features checks before running.
   */
  ignoreValence?: boolean;
  /**
   * Enhanced stereochemistry group (AND/OR) for centers with uncertain
   * configuration. Used when multiple stereo centers are correlated
   * (e.g. "both R or both S" = AND group; "one R one S" = OR group).
   */
  stereoGroup?: { type: "and" | "or"; groupId: number };
  /**
   * User override for this atom's ionizable-group pKa, shown and edited in
   * the acid–base/pH panel. Only read when the atom is the proton-bearing
   * atom of a recognised site (engine/acidBase.ts); absent means use the
   * group's typical value. Stored on the atom so it travels with copy/paste,
   * undo and project save/load without a separate override map to prune.
   */
  acidBasePKa?: number;
  /**
   * Query atom properties for structure searching (element list, charge,
   * hydrogen count, etc.). Not used for normal drawing — only for query
   * structures exported to formats that support them (MDL query, SMARTS).
   */
  queryProps?: AtomQueryProps;
  /** 3D Z-coordinate (preserved from CDXML 3D coordinates, XYZ, etc.). */
  z?: number;
}

/** Query atom properties for structure search — mirrors MDL/SMARTS capabilities. */
export interface AtomQueryProps {
  /** Element list: "C N O", "any", "halogen", "hetero", etc. */
  element?: string;
  /** Charge query: "0", "-1", "1", "any" */
  charge?: string;
  /** Hydrogen count: "0", "1", "2", "3", ">=1", "any" */
  hCount?: string;
  /** Isotope: "12", "13", "14", "any" */
  isotope?: string;
  /** Radical state: "none", "singlet", "doublet", "triplet", "any" */
  radical?: string;
  /** Substitution count (number of non-H substituents) */
  substitutionCount?: string;
  /** Ring membership: "ring", "chain", "either" */
  ringMembership?: "ring" | "chain" | "either";
  /** Unsaturated atom flag */
  unsaturation?: boolean;
  /** Reacting center status for reaction queries */
  reactingCenter?: "center" | "not-center" | "no-change" | "broken";
}

/**
 * For a double bond, which side the second line is drawn on:
 *  - "auto" (the default): automatically resolved from the surrounding
 *    structure — the second line is drawn toward whichever side the bonded
 *    atoms' other neighbors sit on (e.g. the interior of a ring). Re-evaluated
 *    live as the molecule changes.
 *  - "center": symmetric, a line offset to each side of the atom-atom axis
 *  - "left" / "right": explicit override — the primary line sits exactly on
 *    the atom-atom axis and the second line is offset to just one side.
 * Irrelevant for order !== 2.
 */
export type DoubleBondSide = "auto" | "center" | "left" | "right";

export interface Bond {
  id: string;
  a1: string; // Atom id
  a2: string; // Atom id
  order: BondOrder;
  stereo: BondStereo;
  doubleSide: DoubleBondSide;
  /** Same emphasis-color mechanism as Atom.highlightColor — see its doc
   * comment (purely visual, not exported). */
  highlightColor?: string;
  /**
   * Dative/coordinate bond (the M\u2190L arrow convention for a ligand's lone
   * pair donated to a metal center), rendered as a plain arrow into
   * whichever endpoint is metal-like \u2014 see BondView.tsx \u2014 instead of any
   * of the usual order/stereo styles. `order` is left at its normal value
   * (1) rather than repurposed as some kind of "order 0"; nothing reads
   * order on a dative bond, and keeping it a normal BondOrder avoids
   * introducing a value every existing order-1/2/3 switch would need to
   * account for. Optional for backward compatibility with drawings saved
   * before this field existed \u2014 absent means an ordinary covalent bond,
   * same as every dative bond before this feature shipped.
   *
   * Deliberately excluded from usedValence's sum (see valence.ts) on
   * *both* ends, not just the donor: the ligand atom's own valence is
   * already fully accounted for by its other, ordinary bonds (e.g. NH3's
   * nitrogen is already valence-satisfied by its three N-H bonds; the
   * dative bond to a metal is additional credit from a lone pair, not a
   * fourth covalent connection in the counted sense), and the metal side
   * already has no VALENCE entry to violate regardless.
   */
  dative?: boolean;
  /**
   * Hollow wedge bond — a wedge drawn as an outline only (transparent fill),
   * used for stereochemistry where the solid wedge would be ambiguous.
   * Only meaningful when `stereo === "hollowWedge"`.
   */
  hollow?: boolean;
  /**
   * Query bond properties for structure searching (e.g. "single or double",
   * "any", "aromatic"). Not used for normal drawing — only for query
   * structures exported to formats that support them (MDL query, SMARTS).
   */
  queryProps?: BondQueryProps;
}

/** Query bond properties for structure search — mirrors MDL/SMARTS capabilities. */
export interface BondQueryProps {
  /** Bond order query: "1", "2", "3", "1 2", "1 2 3", "aromatic", "any" */
  order?: string;
  /** Topology: "ring", "chain", "either" */
  topology?: "ring" | "chain" | "either";
  /** Reacting center status for reaction queries */
  reactingCenter?: "center" | "not-center" | "no-change" | "broken";
}

/** Live, uncommitted preview of a bond being dragged out from an atom. */
export interface BondPreview {
  from: string; // Atom id the bond is being dragged from
  to: Point; // Current (possibly snapped) endpoint
  targetAtomId: string | null; // Set when the drag is hovering an existing atom
  targetBondId: string | null; // Set when the drag has snapped onto an existing bond's line (no nearby atom)
}

/** Live state while repositioning a single atom that has exactly one bond
 * — the one case moving an existing atom can meaningfully snap to an
 * angle the same way drawing a new bond does (see useCanvasInteractions's
 * "move" drag handling: default snaps to 30° with length following the
 * drag, Ctrl/Cmd locks the length instead and snaps to a finer 15°, Shift
 * frees both). Lets MoleculeCanvas show the same length/angle readout
 * used while drawing. */
export interface AtomMoveAnchor {
  atomId: string; // The atom actually being moved
  neighborPos: Point; // Its one bonded neighbor's (fixed) position
}

/**
 * Live, uncommitted preview of a carbon chain being dragged out with the
 * chain tool — see engine/chainPlacement.ts. `from` is the existing atom
 * the chain grows from, or null if the press started on empty canvas (in
 * which case a fresh anchor atom is what `anchor` previews and what
 * `points` continues from). Only shown once the drag has grown at least
 * one bonded atom — a plain click with no real drag just drops a single
 * unbonded carbon at `anchor` with no preview needed first.
 */
export interface ChainPreview {
  from: string | null;
  anchor: Point; // Position the chain's first bond is drawn from
  points: Point[]; // World-space positions of each new bonded atom, in order
}

/**
 * How a new ring attaches to what's already on the canvas — shared by the
 * real placement (engine/ringPlacement.ts's placeRing) and its live hover
 * preview, so the preview always matches exactly what gets placed:
 * - "none": dropped centered at a point on empty canvas.
 * - "atom": fused through a single existing atom, extending away from its
 *   existing bonds.
 * - "bond": fused directly onto an existing bond, which becomes one edge
 *   of the new ring (both its atoms are reused, unmoved).
 */
export type RingAttachment =
  | { type: "none" }
  | { type: "atom"; atomId: string }
  | { type: "bond"; a1: string; a2: string };

export interface Molecule {
  atoms: Record<string, Atom>;
  bonds: Record<string, Bond>;
  /** See HapticBond's own doc comment. Always present at runtime going
   * forward (emptyMolecule initializes it to {}, and every
   * Molecule-producing function in this codebase sets it) -- but a
   * project file or autosave snapshot saved before this field existed
   * won't have it, so anything that loads a Molecule from outside this
   * app's own runtime (see io/project.ts's importProject/
   * migrateMolecule) must still defend against it being absent rather
   * than trusting this comment alone. */
  hapticBonds: Record<string, HapticBond>;
  /** See AromaticRingDisplay's own doc comment. Same "always present at
   * runtime, but migrate on load" caveat as hapticBonds above applies
   * here too. */
  aromaticRingDisplays: Record<string, AromaticRingDisplay>;
  /** S-groups (structural groups) for polymers, mixtures, components,
   * multiple attachments, etc. — MDL MOL/SDF extension. Preserved for
   * round-trip fidelity with formats that support them. */
  sgroups?: Record<string, SGroup>;
  /**
   * ChemDraw reaction schemes and their steps, preserved across CDXML
   * import/export. A scheme groups whole structures on the page (reactants
   * and products) with the arrow(s) connecting them, so ChemDraw can treat
   * the reaction as one object for renumbering and reaction-format export.
   *
   * Lives on the molecule rather than as a separate document field — like
   * sgroups — so undo, tabs, autosave and the native project format carry it
   * with no parallel plumbing. The atom ids refer to this molecule's own
   * atoms; the arrow ids refer to the sibling annotation map in the store /
   * project tab, so those are pruned when an arrow is deleted. Absent means
   * the drawing has no scheme grouping (the overwhelmingly common case).
   */
  schemes?: ReactionScheme[];
  /**
   * Reagent table for the reaction on this sheet: roles, equivalents,
   * masses, volumes and yield. Lives on the molecule (like schemes) so
   * undo, tabs, autosave and the project format carry it with no parallel
   * plumbing. Rows may name the scheme they belong to when the sheet has
   * more than one; absent means the drawing has no table.
   */
  reagentTable?: ReagentTable;
  /**
   * Live catalytic cycles. Each cycle draws a ring of directed arcs around
   * the structures that are its intermediates; the geometry is recomputed
   * from the atoms' current positions every time it is rendered, so moving
   * an intermediate keeps its arc attached instead of leaving a stale
   * hand-placed ring behind.
   *
   * Like schemes and sgroups, cycles live on the molecule so undo, tabs,
   * autosave and the native project format carry them without parallel
   * plumbing. The atom ids refer to this molecule's own atoms; cycles whose
   * nodes lose all their atoms are pruned on load and on delete.
   */
  cycles?: CatalyticCycle[];
  /**
   * R-group definitions: substituent fragments attached to the drawing's
   * placeholder R labels ("R", "R1", "R'" — see model/atomLabelParser.ts's
   * "generic" case and model/valence.ts's isPlaceholderLabel). A definition
   * is the fragment as drawn: `molecule` holds the substituent's own atoms
   * and bonds, and `attachmentAtomId` names the fragment atom that bonds
   * onto the R placeholder at expansion time (model/rgroups.ts).
   *
   * Like schemes/sgroups/cycles, rgroups live on the molecule so undo, tabs,
   * autosave and the native project format carry them without parallel
   * plumbing. Keyed by definition id; the store's Define action keeps at
   * most one definition per label (redefining a label replaces it), which
   * matches the one-definition-per-label convention expansion is written
   * around while the record shape still allows several. Absent means the
   * drawing has no R-group definitions (the overwhelmingly common case).
   */
  rgroups?: Record<string, RGroupDefinition>;
}

/** An R-group definition: a substituent fragment bound to one placeholder
 * label. The fragment is stored exactly as it was drawn on the canvas
 * (defineRGroup extracts the selected atoms/bonds verbatim); its atom at
 * `attachmentAtomId` is the point that bonds onto the R placeholder when
 * the generic structure is expanded. */
export interface RGroupDefinition {
  id: string;
  /** The placeholder label this substituent fills ("R", "R1", …) — matched
   * exactly against the drawn atoms' `group` text at expansion time. */
  label: string;
  /** The fragment atom that bonds onto the R placeholder. */
  attachmentAtomId: string;
  /** The substituent fragment as drawn (its own atom/bond id space). */
  molecule: Molecule;
}

/** One intermediate of a catalytic cycle: the atoms of a whole structure. */
export interface CatalyticCycle extends ZOrdered {
  id: string;
  /** Centre of the ring, in drawing units. */
  centre: Point;
  /** Distance from the centre to the arcs, in drawing units. */
  radius: number;
  /** True when the arcs run clockwise on screen. */
  clockwise: boolean;
  /** One entry per intermediate, each a list of atom ids. The array order
   * is the traversal order around the ring; each node's angular position is
   * derived from its atoms, so a node may be moved without reordering. */
  nodes: string[][];
  /** Optional reagent-in/product-out arrows attached to the ring. */
  sides?: CycleSide[];
  /** Angular gap kept clear around each node, in radians. Defaults to a
   * value derived from the node's own size. */
  gap?: number;
  /** Multiplier for arrowheads, labels and hit targets. Default 1. */
  scale?: number;
  /** Optional caption drawn above the ring. */
  label?: string;
}

/** A side arrow on a catalytic cycle: a reagent entering or a product
 * leaving the ring. */
export interface CycleSide {
  id: string;
  /** "in" points toward the ring, "out" points away from it. */
  direction: "in" | "out";
  /** Attachment angle in radians (0 = right, increasing clockwise). */
  angle: number;
  /** Optional reagent/product label drawn at the arrow's outer end. */
  label?: string;
}

/** One reaction step: the structures on either side of an arrow. */
export interface ReactionStep {
  id: string;
  /** Atom ids making up the reactant structure(s), in file order. */
  reactantAtomIds: string[];
  /** Atom ids making up the product structure(s), in file order. */
  productAtomIds: string[];
  /** Annotation ids of the arrows connecting the two sides. */
  arrowIds: string[];
}

/** A ChemDraw scheme — one or more reaction steps treated as a unit. */
export interface ReactionScheme {
  id: string;
  steps: ReactionStep[];
}

/** What a reagent table row is in the reaction. */
export type ReagentRole = "reactant" | "reagent" | "catalyst" | "solvent" | "product";

/**
 * One row of a reagent table.
 *
 * Only the independently known quantities are stored: name, role, molecular
 * weight, equivalents, and whichever measure of amount the chemist actually
 * has (mmol, density or concentration). mmol/mass/volume are derived by
 * `model/reagentTable.ts` so a table can never disagree with itself — edit
 * the equivalents and every computed column follows.
 *
 * `mmol` is the one stored amount: set it on the limiting reagent to define
 * the batch scale; other rows derive from equivalents. A row with neither a
 * structure nor a molecular weight still appears (reagents such as "sat.
 * NH4Cl" are measured by volume).
 */
export interface ReagentRow {
  id: string;
  name: string;
  role: ReagentRole;
  /** Computed from `atomIds` when present, else typed. */
  formula?: string;
  /** g/mol. Computed from `atomIds` when present, else typed. */
  mw?: number;
  /** Molar equivalents relative to the limiting reagent. */
  equivalents?: number;
  /** Batch amount in mmol. Meaningful on the limiting row; an override
   * elsewhere. */
  mmol?: number;
  /** g/mL, for a liquid measured by volume. */
  density?: number;
  /** mol/L, for a solution measured by volume. */
  concentration?: number;
  /** Isolated yield, products only. 100 or absent means quantitative. */
  yieldPercent?: number;
  /** Exactly one row is normally limiting; the first reactant is the
   * fallback when none is marked. */
  limiting?: boolean;
  /** The structure this row came from, so formula/MW stay in step with the
   * drawing. */
  atomIds?: string[];
  /** The scheme this row belongs to, when the sheet has several. */
  schemeId?: string;
}

/** The reagent table of a sheet (or of one scheme within it). */
export interface ReagentTable {
  rows: ReagentRow[];
  /** Batch size in mmol used when no row is marked limiting. Defaults to 1. */
  scaleMmol?: number;
}

/** S-group (structural group) types per MDL specification. */
export type SGroupType = "SRU" | "MON" | "MER" | "COP" | "CRO" | "MOD" | "GRA" | "COM" | "SUP" | "MUL" | "DAT" | "ANY";

/** S-group (structural group) for polymer representation, mixtures, etc. */
export interface SGroup {
  id: string;
  type: SGroupType;
  /** Atom IDs belonging to this S-group */
  atomIds: string[];
  /** Bond IDs belonging to this S-group (for bracket attachment) */
  bondIds?: string[];
  /** Bracket style for polymer S-groups */
  bracketStyle?: "square" | "curly" | "round" | "none";
  /** Bracket coordinates for polymer S-groups */
  bracketCoords?: { x: number; y: number }[];
  /** Subscript for polymer repeat count */
  subscript?: string;
  /** Superatom label (for abbreviated groups) */
  label?: string;
  /** Data S-group fields (for arbitrary data attachment) */
  data?: Record<string, string>;
  /** Parent S-group ID (for nested S-groups) */
  parentId?: string;
  /** Component S-group: component IDs in a mixture */
  componentIds?: string[];
  /** This app's bracket-annotation ids that draw the group's brackets. The
   * annotation map is a sibling of the molecule, so these are pruned when a
   * bracket is deleted or a project file's annotations are sanitized. */
  bracketAnnotationIds?: string[];
}

/**
 * A bond from a metal atom to the centroid of a set of atoms (typically a
 * ring) rather than to one specific atom \u2014 the standard notation for
 * hapticity (e.g. ferrocene's Fe-to-Cp bonds, \u03b75). Deliberately kept as
 * its own top-level collection rather than folded into Bond/mol.bonds:
 * the ring atoms keep their own ordinary bonds to each other in mol.bonds
 * exactly as always (an \u03b75-Cp ring is still just a normal 5-membered
 * carbon ring chemically), so nothing about valence checking, ring
 * perception, or double-bond-side placement needs to know hapticity
 * exists at all \u2014 only rendering (a line to the ring's live-computed
 * centroid, see HapticBondView.tsx) and the context-menu action that
 * creates/removes these treat it specially. molfile/SMILES export
 * currently drop these entirely rather than writing something invalid:
 * neither format has a real representation for a multi-center bond
 * (MDL's own "multiple attachment" SGroup extension isn't implemented by
 * this app's molfile reader/writer, and mainline SMILES has no hapticity
 * notation at all), so a ferrocene-like structure round-trips through
 * either format as a bare metal atom plus disconnected rings \u2014
 * chemically incomplete, but not silently wrong, and still fully
 * preserved in this app's own native project format (a plain JSON dump
 * of the whole Molecule, hapticBonds included).
 */
export interface HapticBond {
  id: string;
  metalAtomId: string;
  /** The ring (or other ligand fragment) atoms the bond is drawn to the
   * centroid of. At least 2 \u2014 a single atom wouldn't need a centroid, and
   * should just be an ordinary Bond or a dative Bond instead. */
  ringAtomIds: string[];
}

/**
 * A ring the person has explicitly chosen to draw with an inscribed
 * circle instead of its own Kekule alternating-double-bond lines -- see
 * engine/aromaticRings.ts for the ring-detection/eligibility logic this
 * pairs with, and ContextMenu's "Toggle aromatic circle" action for
 * where it's set. Purely a rendering choice, the same way Bond.doubleSide
 * is: toggling it never touches any atom's or bond's own data (the bonds
 * keep their real alternating single/double orders underneath), so it
 * has no effect on formula, valence, or any export format -- the circle
 * is drawn on top, and that ring's double bonds simply skip drawing
 * their own second line while it's on.
 *
 * atomIds is the ring's own atom ids; order doesn't matter for matching
 * (see findAromaticRingDisplay) but is kept in ring-walk order since
 * that's what the geometry that creates one already has on hand.
 */
export interface AromaticRingDisplay {
  id: string;
  atomIds: string[];
}

export interface Point {
  x: number;
  y: number;
}

export interface ViewTransform {
  scale: number;
  tx: number;
  ty: number;
}

/**
 * A tab's page/drawing setup, mirroring the parts of ChemDraw's CDXML header
 * that decide how the drawing sits on paper. Every value is in CDXML drawing
 * units, which are points (1/72 inch): ChemDraw's default fixed bond is
 * 30 pt (0.4167 in), and an A4 page is 595.28 x 841.89 pt.
 *
 * Stored per tab rather than per molecule because it describes the page a
 * drawing is printed/exported on, not the chemistry itself. Absent in project
 * files written before this field existed; loaders substitute
 * model/pageSetup.ts's defaultPageSetup().
 */
export interface PageSetup {
  /** Top-left corner of the page box, in drawing units. Normally (0, 0). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Fixed bond length (CDXML BondLength). Default 30 pt. */
  bondLength: number;
  /** Atom-label margin (CDXML MarginWidth). Default 2 pt. */
  marginWidth: number;
  /**
   * Printable margin kept clear on every side of the page, in points.
   * Optional for files written before the page dialog existed; absent means
   * model/pageSetup.ts's DEFAULT_PAGE_MARGIN.
   */
  margin?: number;
}

/**
 * Draw-order override shared by canvas objects that can be restacked.
 * Objects without one sort as 0, preserving their insertion order; the
 * bring/send commands assign explicit values so the result is stable across
 * saves. Atoms and bonds are structural and always keep their layer.
 */
export interface ZOrdered {
  zOrder?: number;
}

export type ToolId =
  | "select"
  | "lasso"
  | "pan"
  | "erase"
  | "bond-1"
  | "bond-2"
  | "bond-3"
  | "wedge"
  | "dash"
  | "wavy"
  | "bold"
  | "bold-hash"
  | "dashed"
  | "dative"
  | "hollow-wedge"
  | "atom"
  | "chain"
  | "ring"
  | "functional-group"
  | "charge-plus"
  | "charge-minus"
  | "lone-pair"
  | "radical"
  | "isotope"
  | "stereo-label"
  | "map-number"
  | "text"
  | "arrow"
  | "bracket"
  | "shape"
  | "orbital"
  | "tlc"
  | "cycle"
  | "plus";

/** Live, uncommitted rectangle-selection ("marquee") drag, in world coordinates. */
export interface MarqueeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RotationSession {
  /** Identifies which exact set of atoms this session belongs to (sorted
   * ids joined) — a session only ever applies to the precise selection it
   * was captured for; grabbing the rotate handle on a different
   * selection starts a fresh one. */
  key: string;
  /** The fixed pivot point for every drag in this session, captured once
   * at the very first grab and reused by every subsequent drag on the
   * same selection — needed so "degrees rotated so far" stays a clean,
   * unambiguous number to snap against (recomputing a fresh
   * bounding-box center each grab would let that drift). */
  center: Point;
  /** Each atom's position the moment this session started — i.e. before
   * any rotation in this streak — so "reset rotation" can restore them
   * directly rather than trying to invert a chain of transforms. */
  original: Record<string, Point>;
}

export interface RingTemplate {
  id: string;
  label: string;
  sides: number;
  aromatic: boolean;
  /**
   * Element overrides for specific ring vertex positions (0-indexed,
   * walking the ring in placement order). Omitted positions default to
   * Carbon. When fusing onto an existing atom (position 0 is that atom),
   * position 0's override is skipped rather than mutating the existing
   * atom — see placeRing.
   */
  heteroatoms?: { position: number; element: Element }[];
  /**
   * Explicit order for ring bond i (connecting vertex i to vertex
   * (i+1)%sides), overriding the generic "every other bond is a double
   * bond" heuristic used for plain carbocycles. Needed for heteroaromatic
   * rings (furan, pyrrole, imidazole, ...) whose double-bond pattern isn't
   * just alternation starting at 0.
   */
  bondOrders?: BondOrder[];
  /**
   * Marks a template that isn't a single point-symmetric polygon (e.g.
   * naphthalene's two fused hexagons) and therefore can't use the generic
   * sides/heteroatoms/bondOrders geometry in placeRing — it's placed by its
   * own dedicated function instead (see engine/ringPlacement.ts) and gets
   * its own picker icon (see Sidebar/RingPicker.tsx) rather than the
   * generic MiniRing polygon.
   */
  fused?: boolean;
  /**
   * Fixed atom/bond layout for templates whose 2D geometry isn't a single
   * regular polygon — the chair/boat cyclohexane projections, the decalins
   * (which also carry explicit bridgehead hydrogens) and norbornane. When
   * present this replaces the generic sides/heteroatoms/bondOrders geometry
   * in placeRing and previewRingLoops; see engine/ringPlacement.ts.
   *
   * Coordinates are in world px at the same scale as BOND_LEN (42), with the
   * layout's bounding-box centre at the origin. They are rigidly rotated +
   * translated into place, and scaled uniformly when fusing onto an
   * existing bond whose length differs from the layout's attach edge.
   */
  layout?: RingTemplateLayout;
}

/** One atom in a RingTemplate's fixed `layout` (see that field's doc
 * comment). `key` is local to the template only. */
export interface RingTemplateLayoutAtom {
  key: string;
  element: Element;
  x: number;
  y: number;
  /** Formal charge, omitted (0) for everything in the built-in layouts. */
  charge?: number;
}

/** One bond in a RingTemplate's fixed `layout`. `order` defaults to single;
 * `stereo` defaults to "none". */
export interface RingTemplateLayoutBond {
  from: string;
  to: string;
  order?: BondOrder;
  stereo?: BondStereo;
}

export interface RingTemplateLayout {
  atoms: RingTemplateLayoutAtom[];
  bonds: RingTemplateLayoutBond[];
  /** Ring-walk cycles used to draw the hover preview, one point loop per
   * ring. Explicit hydrogens/bridges are deliberately left out so the
   * preview reads as the ring outline, not the full skeleton. */
  loops: string[][];
  /** Atom key that fuses onto an existing atom when the ring tool is used
   * over an atom. Falls back to the layout's first atom when omitted. */
  attachAtom?: string;
  /** Bond endpoint keys that fuse onto an existing bond when the ring tool
   * is used over a bond. Falls back to the first two atoms when omitted. */
  attachBond?: [string, string];
}

/** One atom in a FunctionalGroupTemplate's local layout — see that type's
 * doc comment for the coordinate convention. */
export interface FunctionalGroupAtom {
  /** Local id, unique within this template only (freely reused across
   * different templates) — referenced by FunctionalGroupBond.from/to and
   * by the template's own attachKey. */
  key: string;
  element: Element;
  x: number;
  y: number;
  /** Formal charge, for groups that need one (e.g. nitro's N+/O-).
   * Omitted (0) for everything else. */
  charge?: number;
}

export interface FunctionalGroupBond {
  from: string;
  to: string;
  order: BondOrder;
}

/**
 * A pre-made functional group (carboxylic acid, ketone, amine, ...)
 * insertable via the sidebar's functional-group tool, attached through a
 * single point — either fused onto an existing atom (extending away from
 * its existing bonds, the same convention as a single-ring RingTemplate's
 * atom attachment) or dropped centered on an empty-canvas click.
 *
 * Coordinate convention: `attachKey` names the local atom that plays the
 * role of the attachment point. Local coordinates are otherwise free-form
 * (drawn however reads clearly at BOND_LEN scale), but by convention
 * `attachKey` sits at local (0, 0) and the group extends toward +x (i.e.
 * its own bonded neighbor(s) have positive local x) — placeFunctionalGroup
 * figures out the real-world rotation from that, mirroring how
 * engine/ringPlacement.ts orients a ring off an attach atom.
 *
 * When attaching onto an existing atom, that atom's own element/identity
 * is left untouched (attachKey is a template-only placeholder for wherever
 * the attachment lands) — same reasoning as RingTemplate.heteroatoms'
 * "don't overwrite an existing atom" rule.
 */
export interface FunctionalGroupTemplate {
  id: string;
  label: string;
  /** Groups related templates together in the picker (e.g. every amino
   * acid side chain under one heading) instead of one long
   * undifferentiated grid — see FunctionalGroupPicker.tsx. Purely a
   * display grouping; has no effect on placement. */
  category: string;
  atoms: FunctionalGroupAtom[];
  bonds: FunctionalGroupBond[];
  attachKey: string;
}

export type FunctionalGroupAttachment = { type: "none" } | { type: "atom"; atomId: string };

/**
 * The app's visual workspace. Every value is a plain palette of CSS custom
 * properties applied via a `[data-theme="..."]` selector on <html>
 * (styles/theme.css) — nothing about a theme is reachable from TypeScript
 * beyond this union and styles/themes.ts's per-theme metadata, which is why
 * switching one is a single attribute write with no canvas or 3D re-render.
 *
 * "dark", "slate" and "oled" are the dark-camp themes: see
 * styles/themes.ts's isDarkTheme, which is what the few places that can't
 * just read a CSS variable (export backgrounds, the 3D viewer's WebGL
 * clear color, the canvas' ink colors on a white canvas) branch on.
 */
export type Theme = "light" | "dark" | "chemdraw" | "slate" | "oled";

/**
 * The drawing canvas's own background — independent of the app theme, since
 * a plain white canvas is what most people want for screenshots regardless
 * of which theme they're editing in. "theme" restores the theme's own
 * canvas background (with its grid-dot pattern).
 *
 * Available in every theme, the dark ones included: the canvas subtree
 * re-resolves its ink/selection colors for a white background (see the
 * rule in styles/theme.css) rather than dark themes forbidding the
 * setting outright as they once did.
 */
export type CanvasBackground = "white" | "theme";

/**
 * Reaction-arrow variants. Rendered by ArrowAnnotationView; the marker ids
 * referenced there must stay in sync with these names.
 *  - "forward": a single straight arrow, A -> B
 *  - "equilibrium": two stacked full arrows pointing opposite directions
 *  - "resonance": a double-headed arrow (<->), for resonance structures
 *  - "retrosynthetic": the disconnection arrow (a double-shafted arrow with
 *    an open head, pointing at the precursor) — the reverse-planning
 *    notation of synthetic analysis
 *  - "curved" / "curvedReverse": a single curved arrow bulging to one side
 *    or the other (e.g. for mechanism/electron-pushing style flow). Bulge
 *    amount is user-adjustable via `curvature` (see ArrowAnnotation).
 *  - "dashed": straight arrow with dashed shaft (projected/multi-step)
 *  - "double": double-shaft arrow (⇒) for strong equilibrium
 *  - "bold": thick-shaft arrow for emphasis
 *  - "openHead": arrow with open (hollow) head (▷)
 *  - "circleHead": arrow with circle terminus (◦→)
 *  - "diamondHead": arrow with diamond terminus (◆→)
 *  - "tailed": arrow with tail feather (→→)
 */
export type ArrowVariant = "forward" | "equilibrium" | "resonance" | "retrosynthetic" | "curved" | "curvedReverse" | "dashed" | "double" | "bold" | "openHead" | "circleHead" | "diamondHead" | "tailed";

/** Full-arrowhead (electron pair) size. Doesn't apply to the fishhook
 * (single-electron) style, which only ever comes in one size. */
export type ArrowHeadSize = "small" | "medium" | "large";

export interface ArrowAnnotation extends ZOrdered {
  id: string;
  kind: "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  variant: ArrowVariant;
  /**
   * Perpendicular bulge distance (world/pixel units) for "curved" and
   * "curvedReverse" variants, adjustable by dragging the curve's control
   * handle. Ignored by the other variants. Optional for backward
   * compatibility with annotations saved before this field existed — a
   * sensible default (proportional to arrow length) is used when absent.
   */
  curvature?: number;
  /**
   * Draws a "curved" / "curvedReverse" arrow as a circular arc instead of the
   * default parabola: same ends and same height, but steeper at both ends, so
   * a short arrow still points at its target. Ignored by the other variants.
   * Absent means the parabola, which is how every older drawing reads.
   */
  arc?: boolean;
  /**
   * Arrowhead style: "full" (default, both barbs — a bonding electron
   * *pair* moving) or "single" (one barb only, a "fishhook" — a *single*
   * electron moving, as in radical/homolytic mechanisms). Optional for
   * backward compatibility; absent means "full".
   */
  barb?: "full" | "single";
  /**
   * Full-arrowhead size — small/medium/large. Only meaningful when `barb`
   * is "full" (or absent, which also means "full"); ignored for fishhooks.
   * Optional for backward compatibility; absent means "medium", which is
   * also the only size that existed before this field did, so old
   * annotations render identically to how they always did.
   */
  headSize?: ArrowHeadSize;
  /**
   * Renders the arrow's shaft as a dashed line instead of solid — the
   * notation for a projected/multi-step flow (or simply a lighter visual
   * weight in a busy scheme). Optional for backward compatibility; absent
   * means solid. Applies to the straight variants (forward, equilibrium,
   * resonance, retrosynthetic); curved arrows ignore it (their bulge is
   * the distinguisher, and a dashed curve reads as something else
   * entirely — a delocalization path).
   */
  dashed?: boolean;
  /**
   * Head style override — allows "open" (hollow), "circle", "diamond",
   * "retro" (retrosynthetic), "half" (fishhook) independent of variant.
   * When set, overrides the variant's default head appearance.
   */
  headStyle?: "full" | "open" | "circle" | "diamond" | "retro" | "half";
  /**
   * Tail style override — "none" (default), "full", "half", "open".
   * When set, adds a tail feather to the arrow.
   */
  tailStyle?: "none" | "full" | "half" | "open";
  /**
   * Shaft style override — "solid" (default), "dashed", "bold", "double".
   * When set, overrides the variant's default shaft appearance.
   */
  shaftStyle?: "solid" | "dashed" | "bold" | "double";
}

export type BracketVariant = "paren" | "square" | "curly";
/** Which way the glyph opens: "open" renders ( [ { , "close" renders ) ] } */
export type BracketFacing = "open" | "close";

/** A single resizable bracket glyph (place one "open" and one "close" to enclose a fragment). */
export interface BracketAnnotation extends ZOrdered {
  id: string;
  kind: "bracket";
  x: number;
  y: number;
  width: number;
  height: number;
  variant: BracketVariant;
  facing: BracketFacing;
}

/**
 * A draggable, richly-formatted text box for reaction conditions, labels,
 * etc. `html` holds a small safe subset of inline markup (b, i, u, sub, sup,
 * span with inline font-size/color/font-family) produced by the annotation
 * format toolbar, or carried over from an imported CDXML caption's font
 * table. `height` is kept in sync with the rendered content (see
 * TextAnnotationView) purely so the surrounding <foreignObject> is sized
 * correctly and so hit-testing/selection outlines match the visible box.
 */
export interface TextAnnotation extends ZOrdered {
  id: string;
  kind: "text";
  x: number;
  y: number;
  width: number;
  height: number;
  html: string;
  fontSize: number;
  /**
   * Atom ids this text belongs *in front of* — only set on the stoichiometric
   * coefficient the reaction builder places before a structure ("2 H2 + O2").
   * It lets Clean Reaction re-anchor the coefficient after it has moved the
   * structure, and tells the reaction interpreter that this text is a
   * coefficient rather than a condition above/below an arrow.
   */
  coefficientFor?: string[];
}

export type Annotation = ArrowAnnotation | TextAnnotation | BracketAnnotation | ShapeAnnotation | OrbitalAnnotation | TlcPlateAnnotation;

/**
 * A document-level selection group: atoms, annotations and catalytic cycles
 * that move/rotate together and are selected as one unit.
 *
 * Groups live on the tab rather than the molecule (see ProjectTab.groups)
 * because they name annotations too, and annotations are a sibling map. An
 * object may belong to at most one group; groupSelection() re-homes members
 * from any group it absorbs, so membership stays unambiguous.
 */
export interface ObjectGroup {
  id: string;
  atomIds: string[];
  annotationIds: string[];
  cycleIds: string[];
}

/** Graphics-primitive shapes: the plain drawing objects ChemDraw's tools
 * palette offers alongside chemistry-specific glyphs (boxes around scheme
 * steps, an oval callout, a plain divider line). `x`/`y`/`width`/`height`
 * is the object's bounding box; "line" connects the box's (x, y) corner to
 * its (x + width, y + height) corner, so a dragged-out diagonal survives.
 * `filled` solid-fills rectangles/ellipses (ChemDraw's "Filled" toggle) and
 * is ignored by lines. Additional styling: fillPattern, lineStyle, lineCap,
 * lineJoin for full ChemDraw compatibility. */
export type ShapeVariant =
  | "rectangle"
  | "ellipse"
  | "line"
  | "polygon"
  | "arc"
  | "curve"
  | "polyline"
  | "roundedRect"
  | "triangle"
  | "hexagon"
  /** Lab-glassware glyphs (Phase-10 template-library expansion): simple
   * line-art drawings generated from the shape's bounding box, for
   * annotating procedures/schemes. Rendered by ShapeAnnotationView via
   * glasswarePath(); picked from the shape tool's variant grid. */
  | "beaker"
  | "erlenmeyerFlask"
  | "roundBottomFlask"
  | "testTube";

export interface ShapeAnnotation extends ZOrdered {
  id: string;
  kind: "shape";
  x: number;
  y: number;
  width: number;
  height: number;
  variant: ShapeVariant;
  filled?: boolean;
  /** Fill pattern for rectangles/ellipses: "solid" (default), "hatch", "crosshatch", "dots" */
  fillPattern?: "solid" | "hatch" | "crosshatch" | "dots";
  /** Line style: "solid" (default), "dashed", "dotted", "dashdot" */
  lineStyle?: "solid" | "dashed" | "dotted" | "dashdot";
  /** Line cap style: "round" (default), "square", "butt" */
  lineCap?: "round" | "square" | "butt";
  /** Line join style: "miter" (default), "round", "bevel" */
  lineJoin?: "miter" | "round" | "bevel";
  /** For polygon: number of sides (3-12). For arc: sweep angle in degrees. */
  sides?: number;
  /** For arc/curve: start angle in degrees (0 = 3 o'clock) */
  startAngle?: number;
  /** For polyline: array of points relative to x,y */
  points?: Point[];
}

/**
 * Orbital glyphs for mechanism/EMF diagrams — the same drawing objects
 * ChemDraw's "Orbitals" palette offers: a single circle ("s"), the
 * two-lobed dumbbell ("p"), and one free teardrop lobe ("lobe", the
 * half-filled/hybrid single-lobe orbital), plus d-orbital (4-lobed
 * cloverleaf), and hybrid orbitals (sp, sp2, sp3). `x`/`y` is the nucleus
 * (the lobe's pointed end), `size` the lobe length in world px, `angle` the
 * orbital axis in degrees (0 = pointing right; meaningless for "s", which
 * is round). `filled` shades the lobes solid instead of drawing outlines.
 */
export type OrbitalVariant = "s" | "p" | "lobe" | "d" | "sp" | "sp2" | "sp3" | "hybrid";

export interface OrbitalAnnotation extends ZOrdered {
  id: string;
  kind: "orbital";
  x: number;
  y: number;
  size: number;
  angle: number;
  variant: OrbitalVariant;
  filled?: boolean;
}

/**
 * A thin-layer chromatography plate: the frame, the pencil baseline near
 * the bottom, the solvent front near the top, and the spots that migrated
 * up it. Spots are stored as *fractional* positions (0-1 across, and 0 at
 * the baseline to 1 at the solvent front) rather than absolute pixels so
 * resizing the plate carries its spots with it — the same convention as
 * the plate's own Rf values, which is what the fraction actually is.
 * Enhanced with multiple solvent fronts, UV visualization, staining, and
 * lane labels for full ChemDraw compatibility.
 */
export interface TlcSpot {
  /** Horizontal position as a fraction of the plate width (0 = left edge). */
  fx: number;
  /** Migration as a fraction of the baseline-to-front distance (0 = on the
   * baseline, 1 = at the solvent front — numerically the spot's Rf). */
  fy: number;
  /** Spot radius in world px; absent means the default. */
  r?: number;
  /** Optional spot color (a hex string like the atom-highlight colors). */
  color?: string;
  /** Spot label (e.g. compound name, Rf value) */
  label?: string;
  /** UV visualization: 254nm, 365nm, or both */
  uv?: "254" | "365" | "both";
  /** Staining reagent visualization */
  stain?: "iodine" | "ninhydrin" | "kMnO4" | "vanillin" | "p-anisaldehyde" | "dragendorff";
}

export interface TlcPlateAnnotation extends ZOrdered {
  id: string;
  kind: "tlc";
  x: number;
  y: number;
  width: number;
  height: number;
  spots: TlcSpot[];
  /** Baseline position as fraction of height (0 = bottom, default ~0.1) */
  baselineFraction?: number;
  /** Solvent front position(s) as fraction(s) of height (default ~0.9).
   * Array allows multiple solvent fronts for 2D TLC. */
  solventFrontFractions?: number[];
  /** Show UV lamp indicators (254nm/365nm) */
  showUV?: boolean;
  /** UV wavelengths to show */
  uvWavelengths?: ("254" | "365")[];
  /** Staining reagent used (for visualization) */
  stainType?: "iodine" | "ninhydrin" | "kMnO4" | "vanillin" | "p-anisaldehyde" | "dragendorff";
  /** Lane labels (one per lane, left to right) */
  laneLabels?: string[];
  /** Number of lanes (default from spots or 1) */
  laneCount?: number;
  /** Standard plate size preset */
  plateSize?: "20x20" | "10x10" | "5x20" | "custom";
  /** Show Rf values on spots */
  showRfValues?: boolean;
}

/** Live, uncommitted preview of an arrow being dragged out on the canvas. */
export interface ArrowPreview {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Live, uncommitted preview of an orbital being dragged out: the nucleus
 * sits at (cx, cy) and the drag's current point at (x, y) — the vector
 * between them is the orbital's size and axis, so one gesture sets both,
 * the same way an arrow drag sets both its length and direction.
 */
export interface OrbitalDragPreview {
  cx: number;
  cy: number;
  x: number;
  y: number;
}
