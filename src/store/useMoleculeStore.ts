import { create } from "zustand";
import type {
  Annotation, ArrowAnnotation, ArrowHeadSize, ArrowPreview, ArrowVariant, Atom, AtomMoveAnchor, BondOrder, BondPreview, BondStereo, BracketAnnotation, BracketFacing, BracketVariant, CanvasBackground, CatalyticCycle, ChainPreview, CycleSide, Element, FunctionalGroupAttachment, FunctionalGroupTemplate, MarqueeRect, Molecule, ObjectGroup, OrbitalAnnotation, OrbitalDragPreview, OrbitalVariant, PageSetup, Point, ReagentRole, ReagentRow, ReagentTable, RingAttachment, RingTemplate, RotationSession, SGroup, SGroupType, ShapeAnnotation, ShapeVariant, TextAnnotation, Theme, ToolId, TlcPlateAnnotation, TlcSpot, ViewTransform,
} from "../types/chemistry";
import { defaultCurvature, isCurvedVariant, reshapeArrow } from "../model/curvedArrow";
import type { Lang } from "../i18n/translations";
import type { AlignmentGuide } from "../model/alignmentGuides";
import { translate } from "../i18n/translate";
import * as M from "../model/molecule";
import { nextId, reserveIds } from "../model/id";
import { placeRing as placeRingImpl } from "../engine/ringPlacement";
import { placeFunctionalGroup as placeFunctionalGroupImpl } from "../engine/functionalGroupPlacement";
import { addExplicitHydrogens } from "../engine/explicitHydrogens";
import { cleanStructure2D } from "../engine/clean2d";
import { bracketPairLayout, tlcPointToFractions, tlcSpotPosition, pointInRect, dist } from "../model/geometry";
import { DEFAULT_BRACKET_WIDTH, DEFAULT_BRACKET_HEIGHT, BOND_LEN, ISOTOPE_PRESETS, REACTIVE_SITE_PRESETS } from "../model/constants";
import { type UserTemplate, loadUserTemplates, addUserTemplate, removeUserTemplate, addImportedUserTemplates } from "../model/userTemplates";
import { parseAtomLabel } from "../model/atomLabelParser";
import { collapseToGroup, findCollapsibleGroups } from "../model/groupCollapse";
import {
  buildSchemesFromSelection,
  findSchemeForAnnotation,
  findSchemeForAtom,
  pruneSchemeArrowIds,
  schemeArrowIds,
  schemeAtomIds,
} from "../model/reactionSchemes";
import { interpretReaction } from "../engine/reactionInterpret";
import { cleanReaction as cleanReactionImpl, layoutSchemeGrid } from "../engine/reactionLayout";
import { buildReactionRow, reactionRowWidth, type ReactionBuildInput } from "../engine/reactionBuilder";
import {
  clearReactionMap as clearReactionMapImpl,
  mapReactionAtoms as mapReactionAtomsImpl,
  validateReactionMap as validateReactionMapImpl,
  type ReactionMapValidation,
} from "../engine/reactionMapping";
import { DEFAULT_SGROUP_SUBSCRIPT, pruneSGroupAnnotationIds, sgroupBondIds, sgroupBondsTouching } from "../model/sgroups";
import { centroidOf, cycleAtomIds, fragmentsForNodes, suggestedCycleRadius } from "../model/cycles";
import {
  clearRGroups as clearRGroupsImpl,
  defineRGroup as defineRGroupImpl,
  expandGeneric as expandGenericImpl,
} from "../model/rgroups";
import { defaultPageSetup } from "../model/pageSetup";
import { newReagentRow, reagentRowsFromAtoms } from "../model/reagentTable";
import { expandGroupSelection, groupsTouching, pruneObjectGroups, restackByZOrder, type RestackMode } from "../model/groups";
import type { ArrowHeadChoice, ArrowShaftChoice, ArrowTailChoice } from "../model/arrowStyle";
import type { Embed3DMethod } from "../io/embed3d";
import {
  STRUCTURE3D_STYLES,
  STRUCTURE3D_COLOR_SCHEMES,
  STRUCTURE3D_SURFACES,
  DEFAULT_STRUCTURE3D_SURFACE_OPACITY,
  MIN_STRUCTURE3D_SURFACE_OPACITY,
  MAX_STRUCTURE3D_SURFACE_OPACITY,
  clampSurfaceOpacity,
  type Structure3DStyle,
  type Structure3DColorScheme,
  type Structure3DSurface,
} from "../components/Molecule3D/structureStyle";
import { THEME_IDS, nextTheme } from "../styles/themes";

const HISTORY_LIMIT = 100;

/** Rotates a point around `center` (screen-coordinate convention: positive
 * radians turn clockwise on screen). */
function rotateAround(p: Point, center: Point, radians: number): Point {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

/** Rotates an annotation's anchor(s) so a grouped annotation travels with
 * its atoms. Boxes rotate as points; their axis-aligned size is unchanged. */
function rotateAnnotation(annotation: Annotation, center: Point, radians: number): Annotation {
  if (annotation.kind === "arrow") {
    const a = rotateAround({ x: annotation.x1, y: annotation.y1 }, center, radians);
    const b = rotateAround({ x: annotation.x2, y: annotation.y2 }, center, radians);
    return { ...annotation, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }
  const p = rotateAround({ x: annotation.x, y: annotation.y }, center, radians);
  if (annotation.kind === "orbital") {
    return { ...annotation, x: p.x, y: p.y, angle: annotation.angle + (radians * 180) / Math.PI };
  }
  return { ...annotation, x: p.x, y: p.y };
}

/**
 * Atom/cycle origins for the duration of one annotation-group drag.
 *
 * The annotation views already pass a stable `origins` object per drag; using
 * it as a WeakMap key lets this store action translate the group's atoms and
 * cycles from their drag-start positions without every annotation view
 * having to know those objects exist. A new drag allocates a new origins
 * object, so a stale snapshot can never leak into the next gesture.
 */
const annotationGroupDragOrigins = new WeakMap<
  object,
  { atoms: Record<string, Point>; cycles: Record<string, Point> }
>();

function mirrorAnnotation(
  annotation: Annotation,
  center: Point,
  axis: "horizontal" | "vertical"
): Annotation {
  const mx = (x: number, width = 0) => (axis === "horizontal" ? 2 * center.x - x - width : x);
  const my = (y: number, height = 0) => (axis === "vertical" ? 2 * center.y - y - height : y);
  if (annotation.kind === "arrow") {
    return { ...annotation, x1: mx(annotation.x1), y1: my(annotation.y1), x2: mx(annotation.x2), y2: my(annotation.y2) };
  }
  const width = "width" in annotation ? annotation.width : 0;
  const height = "height" in annotation ? annotation.height : 0;
  if (annotation.kind === "orbital") {
    return {
      ...annotation,
      x: mx(annotation.x),
      y: my(annotation.y),
      angle: axis === "horizontal" ? 180 - annotation.angle : -annotation.angle,
    };
  }
  return { ...annotation, x: mx(annotation.x, width), y: my(annotation.y, height) };
}


/** Default size for a shape placed by a near-zero drag (a plain click):
 * a ChemDraw-ish starting box you resize from, not a degenerate sliver. */
const DEFAULT_SHAPE_WIDTH = 72;
const DEFAULT_SHAPE_HEIGHT = 48;
/** Default lobe length for a click-placed orbital (matches a bond-length
 * and a half, so a p orbital spans a bond's width readably). */
const DEFAULT_ORBITAL_SIZE = 42;
/** Default TLC plate for a click: portrait, like a real microscope slide. */
const DEFAULT_TLC_WIDTH = 90;
const DEFAULT_TLC_HEIGHT = 130;
/** TLC spot defaults: radius in world px and the click-grab radius for
 * removing one (world px, matching the annotation hit tolerances). */
const DEFAULT_TLC_SPOT_R = 4;
export const TLC_SPOT_GRAB_RADIUS = 12;
/** Minimum sizes the shape/bracket resize handles enforce (a zero-width
 * shape can't be re-selected or resized back). */
const MIN_SHAPE_SIZE = 4;
const MIN_ORBITAL_SIZE = 8;
const MAX_ORBITAL_SIZE = 400;

const DEFAULT_VIEW: ViewTransform = { scale: 1, tx: 0, ty: 0 };

/** The very first tab every session starts with — there must always be at
 * least one, so this exists outside the store's own id generation flow. */
const INITIAL_TAB_ID = `tab-${nextId()}`;

const LANG_STORAGE_KEY = "enlacecraft-lang";
const SIDEBAR_WIDTH_STORAGE_KEY = "enlacecraft-sidebar-width";
const ONBOARDING_STORAGE_KEY = "enlacecraft-onboarding-seen";
const CANVAS_TIP_STORAGE_KEY = "enlacecraft-canvas-tip-dismissed";
const AUTO_IUPAC_STORAGE_KEY = "enlacecraft-auto-iupac";
const STRUCTURE3D_STYLE_STORAGE_KEY = "enlacecraft-structure3d-style";
const STRUCTURE3D_COLOR_STORAGE_KEY = "enlacecraft-structure3d-color";
const STRUCTURE3D_SURFACE_STORAGE_KEY = "enlacecraft-structure3d-surface";
const STRUCTURE3D_SURFACE_OPACITY_STORAGE_KEY = "enlacecraft-structure3d-surface-opacity";
const COMPUTED_STEREO_STORAGE_KEY = "enlacecraft-computed-stereo";
const FIT_EXPORTS_STORAGE_KEY = "enlacecraft-fit-exports-to-page";
const CLEAN_AS_I_DRAW_STORAGE_KEY = "enlacecraft-clean-as-i-draw";
const SNAP_ANGLE_STORAGE_KEY = "enlacecraft-snap-angle";
const THEME_STORAGE_KEY = "enlacecraft-theme";
const CANVAS_BG_STORAGE_KEY = "enlacecraft-canvas-bg";

/** The selectable angle-snapping increments, in degrees. 0 is "Off" and maps
 * onto snapAngle's non-positive "don't snap" behaviour. Stored as the number
 * itself so the value in the store is directly usable as radians via
 * SNAP_ANGLE_OPTIONS / snapStepRadians. */
export const SNAP_ANGLE_OPTIONS = [0, 15, 30, 45, 60] as const;
export type SnapAngleDegrees = (typeof SNAP_ANGLE_OPTIONS)[number];

/** Converts a stored snap-angle preference into the radians step the pure
 * geometry/engine helpers take. 0 stays 0, which snapAngle treats as "don't
 * snap" rather than dividing by zero. */
export function snapStepRadians(degrees: number): number {
  return degrees > 0 ? (degrees * Math.PI) / 180 : 0;
}

/** Reads the persisted angle-snapping preference, rejecting anything not in
 * SNAP_ANGLE_OPTIONS so a hand-edited or stale value can't put the snapping
 * into a state the UI has no way to represent (or undo). */
function detectSnapAngle(): SnapAngleDegrees {
  try {
    const saved = parseInt(localStorage.getItem(SNAP_ANGLE_STORAGE_KEY) ?? "", 10);
    if ((SNAP_ANGLE_OPTIONS as readonly number[]).includes(saved)) return saved as SnapAngleDegrees;
  } catch {
    // localStorage unavailable — fall through to the default.
  }
  return 30;
}

/** Reads a persisted view preference (a 3D representation, or the app
 * theme), guarding against both an unavailable localStorage and a
 * stale/unknown value from an older build (someone who had a theme or
 * representation that has since been removed, or hand-edited the key).
 * Falls back to the default in both cases. */
function detectStoredPreference<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    if (saved && (allowed as readonly string[]).includes(saved)) return saved as T;
  } catch {
    // localStorage unavailable (e.g. privacy mode) — fall through to default.
  }
  return fallback;
}

/** Same fail-soft reader for a numeric preference (the 3D surface opacity),
 * clamping anything out of range instead of trusting it. */
function detectStoredNumberPreference(key: string, min: number, max: number, fallback: number): number {
  try {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && localStorage.getItem(key) !== null) {
      return Math.min(max, Math.max(min, saved));
    }
  } catch {
    // localStorage unavailable — fall through to default.
  }
  return fallback;
}

/** Boolean preferences are persisted as the strings "true"/"false". */
function detectStoredBooleanPreference(key: string, fallback: boolean): boolean {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "true") return true;
    if (saved === "false") return false;
  } catch {
    // localStorage unavailable — fall through to default.
  }
  return fallback;
}

/**
 * The theme a session starts in: whatever the user last picked.
 *
 * Persisted rather than always starting on light — the five themes are a
 * working-environment choice (dark room, OLED panel, ChemDraw familiarity),
 * not a per-moment toggle, so re-picking on every reload would just train
 * people back to the default. Validated against THEME_IDS so a theme that
 * no longer exists, or a hand-edited key, degrades to light instead of
 * leaving an unstyleable page (see detectStoredPreference).
 */
function detectInitialTheme(): Theme {
  return detectStoredPreference(THEME_STORAGE_KEY, THEME_IDS, "light");
}

/**
 * The store patch both theme actions return: the new theme, already written
 * to localStorage. Kept in one place so setTheme and toggleTheme can't drift
 * on persistence — and so the store update stays a pure function of the
 * argument, with the (potentially throwing) storage write outside it.
 */
function persistTheme(theme: Theme): { theme: Theme } {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // localStorage unavailable (e.g. privacy mode) — the theme just won't
    // survive a reload. Same call-it-a-nicety position every other
    // persisted preference in this store takes.
  }
  return { theme };
}

/** The canvas background to start a session with: the last one explicitly
 *  chosen, else a plain white canvas (screenshot-ready out of the box).
 *
 *  Persisted for the same reason the theme is. Without it, anyone who
 *  deliberately switched to a dark theme's own canvas would silently get a
 *  white one back on every reload, since the white default would win again
 *  each time — so the setting would look like it had stopped working.
 */
function detectInitialCanvasBackground(): CanvasBackground {
  return detectStoredPreference(CANVAS_BG_STORAGE_KEY, ["white", "theme"], "white");
}

/** Persists the canvas background alongside the change itself; see
 *  persistTheme for why the write lives outside the store update. */
function persistCanvasBackground(canvasBackground: CanvasBackground): { canvasBackground: CanvasBackground } {
  try {
    localStorage.setItem(CANVAS_BG_STORAGE_KEY, canvasBackground);
  } catch {
    // localStorage unavailable — the setting just won't survive a reload.
  }
  return { canvasBackground };
}

const DEFAULT_SIDEBAR_WIDTH = 200;
const MIN_SIDEBAR_WIDTH = 88;
const MAX_SIDEBAR_WIDTH = 280;

/** Everything undo/redo restores together. */
interface Snapshot {
  molecule: Molecule;
  annotations: Record<string, Annotation>;
  /**
   * Optional so drag snapshots built by the annotation views (which only
   * know about the molecule/annotations pair) stay valid. Undo preserves the
   * current groups when a snapshot omits them, which is correct for the
   * moves those snapshots come from: moving objects never changes grouping.
   */
  groups?: ObjectGroup[];
}

/**
 * A whole tab's worth of document state — everything Snapshot covers, plus
 * the pan/zoom and undo/redo history, which are also naturally per-document
 * (switching tabs shouldn't let you undo into a different drawing, and
 * each drawing should reopen at whatever pan/zoom it was left at).
 *
 * Only INACTIVE tabs are stored this way, in `tabDocuments`; the active
 * tab's copy of this same data instead lives directly in the store's
 * top-level `molecule`/`annotations`/`view`/`past`/`future` fields — which
 * is what every existing action/component already reads and writes, so
 * none of that code needed to change to support multiple tabs. addTab /
 * switchToTab / closeTab move data between the two representations at the
 * moment of switching, rather than keeping tabDocuments continuously
 * synced (which would mean re-serializing on every keystroke for no
 * benefit, since nothing reads an inactive tab's data in between).
 */
interface TabDocument {
  molecule: Molecule;
  annotations: Record<string, Annotation>;
  /** Document-level object groups; see ObjectGroup. */
  groups: ObjectGroup[];
  view: ViewTransform;
  /** Page geometry for this tab (see PageSetup). Unlike `view`, this is not
   * undoable: it describes the paper, not the drawing. */
  page: PageSetup;
  past: Snapshot[];
  future: Snapshot[];
  hasUnsavedChanges: boolean;
}

/** What the tab strip UI needs for every tab, active or not. */
export interface TabInfo {
  id: string;
  title: string;
}

/** One tab's full data as it appears in a saved .enlacecraft project file
 * (or is handed back out when saving one) — see io/project.ts. */
export interface SavedTab {
  id: string;
  title: string;
  molecule: Molecule;
  annotations: Record<string, Annotation>;
  /** Document-level object groups; absent in files saved before grouping. */
  groups?: ObjectGroup[];
  view: ViewTransform;
  /** Optional so tabs restored from older saves (and the many tests that
   * build a SavedTab by hand) keep working; loadProject substitutes the
   * default when it is absent. */
  page?: PageSetup;
}

const DEFAULT_TEXT_WIDTH = 160;
const DEFAULT_TEXT_HEIGHT = 26;
const DEFAULT_FONT_SIZE = 14;
const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 72;

// Sizing for the reaction-scheme "+" stamp — small and squarish (unlike the
// wide default text box) since it's just holding one bold glyph, and sized
// so a 22px bold "+" doesn't feel cramped inside it.
const PLUS_BOX_WIDTH = 26;
const PLUS_BOX_HEIGHT = 30;
const PLUS_FONT_SIZE = 22;
/** addChargeBracket layout: gap beyond the atoms' bounding box before the
 * bracket glyphs start, gap between the close bracket and the charge
 * label, and the label's own box size (a short ionic charge like "3+" or
 * "2\u2212", not a paragraph). */
const CHARGE_BRACKET_PADDING = 24;
const CHARGE_LABEL_GAP = 2;
const CHARGE_LABEL_WIDTH = 40;
const CHARGE_LABEL_HEIGHT = 22;

// How far above a reaction arrow's midpoint "Add reagent text" drops the
// new (empty) text box — the conventional place to write reagents/conditions.
const REAGENT_TEXT_GAP_ABOVE_ARROW = 6;

// Off by default: this drives a PubChem request per structural edit (even
// debounced), so it should be something the user opts into rather than
// something that starts silently calling out to a third-party API.
function detectAutoIupacName(): boolean {
  try {
    return localStorage.getItem(AUTO_IUPAC_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function detectHasSeenOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === "1";
  } catch {
    // localStorage unavailable — default to showing the welcome tour once,
    // same as a genuinely first-ever visit; worst case it reappears next
    // session too, which is harmless.
    return false;
  }
}

function detectCanvasTipDismissed(): boolean {
  try {
    return localStorage.getItem(CANVAS_TIP_STORAGE_KEY) === "1";
  } catch {
    // localStorage unavailable — show the tip for this session and let the
    // in-memory dismissal hide it until the next reload.
    return false;
  }
}

function detectInitialLanguage(): Lang {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === "en" || saved === "es") return saved;
  } catch {
    // localStorage unavailable (e.g. privacy mode) — fall through to browser language.
  }
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("es") ? "es" : "en";
}

function detectInitialSidebarWidth(): number {
  try {
    const saved = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    const n = saved ? parseInt(saved, 10) : NaN;
    if (Number.isFinite(n)) return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, n));
  } catch {
    // localStorage unavailable — fall through to the default.
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

interface MoleculeStore {
  // --- structural state ---
  molecule: Molecule;
  past: Snapshot[];
  future: Snapshot[];

  // --- tabs: multiple drawings within one project. Only the active tab's
  // document lives in the top-level molecule/annotations/view/past/future
  // fields above/below (see TabDocument's doc comment); tabDocuments holds
  // the rest. ---
  tabs: TabInfo[];
  activeTabId: string;
  tabDocuments: Record<string, TabDocument>;

  /** Set by the embedding API (`readOnly` command). While true, canvas
   * edits, keyboard drawing and undo/redo are refused; the host can still
   * call `set`, which replaces the document wholesale. */
  embedReadOnly: boolean;

  // --- annotation state (reaction arrows / text boxes) ---
  annotations: Record<string, Annotation>;
  selectedAnnotationIds: Set<string>;
  /** The live catalytic cycle the canvas is treating as selected, if any.
   * A transient selection like selectedAnnotationIds — the cycle itself
   * lives in molecule.cycles and is persisted. */
  selectedCycleId: string | null;
  /** Transient smart-alignment lines shown only while an annotation is
   * being dragged; never saved with a document. */
  alignmentGuides: AlignmentGuide[];
  editingTextId: string | null;
  arrowVariant: ArrowVariant;
  arrowBarb: "full" | "single";
  /** Full-arrowhead size for newly-drawn arrows; see ArrowAnnotation.headSize. */
  arrowHeadSize: ArrowHeadSize;
  /** New curved arrows are drawn as circular arcs rather than parabolas. */
  arrowArc: boolean;
  /** Dashed-shaft flag for newly-drawn arrows; see ArrowAnnotation.dashed. */
  arrowDashed: boolean;
  /** Explicit style overrides for newly-drawn arrows. "auto" follows the
   * chosen variant (see model/arrowStyle.ts), so the picker's default rows
   * keep working exactly as before until the user overrides one. */
  arrowHeadStyle: ArrowHeadChoice;
  arrowTailStyle: ArrowTailChoice;
  arrowShaftStyle: ArrowShaftChoice;
  arrowPreview: ArrowPreview | null;
  /** Live circle shown while the cycle tool is dragged out; transient. */
  cyclePreview: { centre: Point; radius: number } | null;
  /** Live drag-to-place preview for the paired open/close bracket tool (see addBracketPair). */
  bracketPairPreview: ArrowPreview | null;
  /** Live drag-to-place preview for the shape tool (corners of the dragged rectangle). */
  shapePreview: ArrowPreview | null;
  /** Live drag-to-place preview for the orbital tool (nucleus + current drag point). */
  orbitalPreview: OrbitalDragPreview | null;
  /** Live drag-to-place preview for the TLC tool (the plate's corner rectangle). */
  tlcPreview: ArrowPreview | null;
  bracketVariant: BracketVariant;
  bracketFacing: BracketFacing;
  /** Shape tool defaults for the next shape drawn; see ShapeAnnotation. */
  shapeVariant: ShapeVariant;
  shapeFilled: boolean;
  /** Orbital tool defaults for the next orbital placed; see OrbitalAnnotation. */
  orbitalVariant: OrbitalVariant;
  orbitalFilled: boolean;

  // --- UI / tool state ---
  tool: ToolId;
  atomElement: Element;
  atomGroup: string | null;
  atomIsotope: string | null;
  /** Selected REACTIVE_SITE_PRESETS id (Nu, Nu:, Nu:-, E, E+) for the next
   * atom the "atom" tool places or relabels — mutually exclusive with
   * atomGroup/atomIsotope, same pattern as those two. */
  atomReactiveSite: string | null;
  atomEditTarget: string | null;
  /** Atom currently showing the free-text label editor (see
   * AtomLabelEditor / model/atomLabelParser.ts) — at most one at a time,
   * opened by middle-clicking an atom, press-and-holding it on touch, or
   * pressing Enter while it's the sole target, closed on
   * commit/Escape/blur. */
  labelEditTarget: string | null;
  hoverAtomId: string | null;
  /** Bond currently under the cursor (only tracked when nothing's being
   * dragged and the cursor isn't over an atom) — used for the ring tool's
   * "fuse onto this bond" hover preview. */
  hoverBondId: string | null;
  /** Cursor's current world position, kept live for tools (atom, ring)
   * that show a live preview of where the next thing will be placed. */
  hoverPoint: Point | null;
  /** Keyboard drawing mode: a keyboard-driven cursor can place atoms and
   * bonds without a pointer. Kept in the store (rather than the hook) so the
   * canvas can draw the cursor and the command palette can toggle it. Never
   * saved or exported. */
  keyboardDrawing: boolean;
  /** World position of the keyboard drawing cursor; null while the mode is
   * off. Arrow keys move it, Enter places at it. */
  keyboardCursor: Point | null;
  atomLabelRevealTargets: Set<string>;
  ringTemplateId: string;
  functionalGroupTemplateId: string;
  /** Manual rotation offset (radians), adjustable by scrolling while
   * hovering the canvas with the functional-group tool active, applied on
   * top of the automatic "point away from existing bonds" orientation —
   * see engine/functionalGroupPlacement.ts. Resets to 0 whenever a
   * different template is picked. */
  /** Explicit angle (radians) for the pending functional-group placement,
   * set by dragging out from the attach point/click before releasing —
   * the same press-drag-release interaction as drawing a bond (see
   * useCanvasInteractions' "functional-group" drag mode). Null means no
   * explicit angle was dragged, so placement falls back to the automatic
   * "point away from existing bonds" orientation — see
   * engine/functionalGroupPlacement.ts. Reset to null after every
   * placement and whenever a different template is picked. */
  functionalGroupDesiredAngle: number | null;
  /** Set for the duration of a functional-group drag (see
   * useCanvasInteractions' "functional-group" drag mode) to the attach
   * point/atom fixed at press time — mirrors bond-dragging keeping its
   * `from` atom fixed while only the angle changes as the cursor moves.
   * MoleculeCanvas's hover/drag preview uses this instead of the live
   * hover position while it's set, so the preview doesn't jump to a
   * different atom if the cursor happens to drift over one mid-drag. Null
   * whenever nothing's being dragged (a plain hover, or not using the
   * tool at all). */
  functionalGroupPendingPlacement: { template: FunctionalGroupTemplate; attachment: FunctionalGroupAttachment; center: Point } | null;
  selected: Set<string>;
  view: ViewTransform;
  /** Page/paper setup for the active tab (see PageSetup); the inactive tabs'
   * copies live in tabDocuments. */
  page: PageSetup;
  /** Document-level object groups for the active tab (see ObjectGroup). */
  groups: ObjectGroup[];
  theme: Theme;
  /** The drawing canvas's own background — separate from the app theme;
   * see CanvasBackground's doc comment. */
  canvasBackground: CanvasBackground;
  /** Overlay square grid lines on the canvas — independent of
   * canvasBackground (works with either a white or themed background).
   * Off by default; purely a visual drawing aid, no effect on the model. */
  showGrid: boolean;
  /** Millimetre/inch/bond-length rulers along the top and left edges.
   * Session-only view aids, off by default and excluded from every export. */
  showRulers: boolean;
  /** A crosshair through the pointer, for lining objects up with the page
   * and rulers. Session-only, off by default, excluded from exports. */
  showCrosshair: boolean;
  /** Draw the page box (from PageSetup) on the canvas. Off by default. */
  showPageOutline: boolean;
  /** When on, SVG/PNG/HTML-viewer exports are framed on the page-setup paper
   * box (same placement math PDF/print use) instead of tightly cropped
   * around the drawing. Off by default — the tight crop is what pasting a
   * picture into a document wants, so page framing is an explicit choice. */
  fitExportsToPage: boolean;
  rulerUnit: "mm" | "in" | "bond";
  setRulerUnit: (unit: "mm" | "in" | "bond") => void;
  toggleShowRulers: () => void;
  toggleShowCrosshair: () => void;
  toggleShowPageOutline: () => void;
  toggleFitExportsToPage: () => void;
  /** When on, dragging a singly-bonded atom keeps the bond length (the
   * persistent form of the Ctrl/Cmd-drag lock); Shift still frees it for
   * one gesture. */
  fixedBondLength: boolean;
  /** When on, drawing keeps snapping to snapAngleDegrees even if freeAngle
   * is also on; Shift still frees the angle for one gesture. */
  fixedAngle: boolean;
  toggleFixedBondLength: () => void;
  toggleFixedAngle: () => void;
  /** Optional “clean as I draw” polish (off by default, persisted): after
   * each bond/chain/atom-with-bond stroke, just the atoms the stroke CREATED
   * relax onto hybridisation-ideal geometry (engine/clean2d), with every
   * pre-existing atom fixed — existing work never moves, and the engine's
   * stereo anchoring means a placed wedge/dash is never touched. Folds into
   * the drawing's own undo entry, so one stroke is still one undo step. */
  cleanAsIdraw: boolean;
  toggleCleanAsIdraw: () => void;
  /** When on, the live IUPAC name panel re-resolves the name automatically
   * (debounced) as the molecule/selection changes, instead of requiring a
   * manual lookup via IupacNameButton. Off by default and persisted like
   * language — see detectAutoIupacName's doc comment for why the default
   * is off. */
  autoIupacName: boolean;
  language: Lang;
  /** Desktop sidebar's width in px, user-resizable by dragging its edge;
   * persisted across sessions like language. Unused on mobile (which uses
   * MobileToolbar instead). */
  sidebarWidth: number;
  status: string;
  bondPreview: BondPreview | null;
  /** See AtomMoveAnchor — set only while dragging a single, singly-bonded
   * atom without Shift held, so MoleculeCanvas can show the same
   * length/angle readout drawing a bond shows. */
  atomMoveAnchor: AtomMoveAnchor | null;
  /** Live drag-to-grow preview for the chain tool; see engine/chainPlacement.ts. */
  chainPreview: ChainPreview | null;
  marqueeRect: MarqueeRect | null;
  /** Live drag-to-grow path (world coords) for the freeform ("lasso")
   * selection tool; null when not actively dragging one. */
  lassoPath: Point[] | null;
  /** The atom waiting for its pair while the map-number tool is active
   * (set by a first click, consumed — and cleared — by a second click on
   * a different atom, which assigns both the same new number). Null when
   * nothing's armed. */
  pendingMapAtom: string | null;
  /** The in-progress (or most recently finished) rotate-handle drag
   * "streak" for whichever selection last used it — see RotationSession's
   * own doc comment. Read by the rotate handle's grab/drag handling for
   * shift-snap's baseline, and by resetRotation. */
  rotationSession: RotationSession | null;
  /** The open right-click context menu, if any — screen coordinates
   * (matches ToolDropdown's own portal-positioning convention) plus
   * whichever atom/bond, if either, was under the cursor when it opened. */
  contextMenu: { x: number; y: number; atomId: string | null; bondId: string | null } | null;
  showHydrogens: boolean;
  monochromeAtoms: boolean;
  /**
   * Whether to outline each ring on the canvas with its aromaticity verdict
   * (engine/aromaticity.ts) — green for aromatic, red for antiaromatic, grey
   * for non-aromatic.
   *
   * Plain transient UI state alongside showHydrogens, deliberately NOT part of
   * the Molecule: it must not be written into a saved project, and toggling it
   * must not create an undo step, since it changes nothing about the
   * structure.
   */
  showAromaticityOverlay: boolean;
  /**
   * Sticky equivalent of holding Shift while drawing: disables the 30-degree
   * angle snap so bonds, chains, arrows and functional groups can be drawn at
   * any angle.
   *
   * Shift does double duty as a transient modifier (see the snap sites in
   * useCanvasInteractions), which works fine for a mouse but is unreachable
   * on touch — there is no second hand to hold a key with, so every
   * touch-drawn bond was forced onto the 30-degree grid. This is the
   * same capability made persistent and toggleable, so a finger can reach it.
   *
   * Only affects *angle* decisions. Shift+click's selection-toggle meaning is
   * deliberately left alone: that's a discrete click action, not a drawing
   * modifier, and binding both to one flag would make a tap unexpectedly
   * start drawing at free angles.
   */
  freeAngle: boolean;
  /** Angle-snapping increment in degrees for newly drawn bonds/chains, 0 =
   * off. Separate from freeAngle: that's a momentary per-drag Shift
   * override, this is a persistent preference. Threaded into the pure
   * model/engine helpers as radians (snapStepRadians) so those stay free of
   * store access. */
  snapAngleDegrees: SnapAngleDegrees;
  setSnapAngleDegrees: (deg: SnapAngleDegrees) => void;
  /** Whether the 3D structure panel is docked next to the 2D canvas. Off
   * by default (a secondary view most edits don't need open) and never
   * persisted — always starts closed, same as any other transient panel
   * state. See components/Molecule3D/Molecule3DView.tsx. */
  show3DView: boolean;
  /** The atom (by 2D id) currently linked between the 3D view and the 2D
   * canvas — set by clicking an atom in the 3D panel's link tool, or by
   * selecting an atom on the canvas while the panel has it open. The canvas
   * draws a ring on it so the correspondence is visible on both sides at
   * once. See components/Molecule3D/atomLink.ts for how a 3D serial is
   * resolved back to a 2D atom. */
  linkedAtomId: string | null;
  setLinkedAtomId: (id: string | null) => void;
  /** Ends the 3D<->2D atom link and cleans up what it left on the canvas:
   * the ring drawn on the linked atom is not a selection (clearSelection
   * deliberately doesn't touch it), so once the 3D panel is gone nothing
   * else could remove it. Drops the link and, with it, the single-atom
   * selection the link tool itself made; a selection built on the canvas
   * (anything bigger than that one atom) is left alone. Called when the
   * 3D panel unmounts — see Molecule3DView.tsx. */
  clear3DAtomLink: () => void;
  /** Which 3D generation method the panel uses — see io/embed3d.ts.
   * "quick" is a fast, collision-free conformer with no energy
   * minimisation; "mmff94" additionally relaxes it against a real force
   * field for geometry closer to a true energy minimum. Sticky across
   * panel toggles/molecule edits within a session, same as any other view
   * preference here. */
  embed3DMethod: Embed3DMethod;
  /** How the 3D structure is drawn (ball-and-stick, space-filling, ...).
   * Unlike the generation method this is a pure view preference, so unlike
   * show3DView it *is* persisted — someone who always wants space-filling
   * shouldn't have to re-pick it every session. See
   * components/Molecule3D/structureStyle.ts. */
  structure3DStyle: Structure3DStyle;
  /** Element coloring used by the 3D viewer; see structureStyle.ts. */
  structure3DColorScheme: Structure3DColorScheme;
  /** Which molecular surface (VDW / solvent-accessible / solvent-excluded)
   * the 3D viewer overlays, or "none" for the plain stick/sphere view. A
   * pure view preference like the style above, so it persists. */
  structure3DSurface: Structure3DSurface;
  setStructure3DSurface: (surface: Structure3DSurface) => void;
  /** Opacity of that surface, 0..1. Persisted and clamped on read/write. */
  structure3DSurfaceOpacity: number;
  setStructure3DSurfaceOpacity: (opacity: number) => void;
  /** When on, the canvas overlays computed (R)/(S) and E/Z descriptors on
   *  the drawing (see engine/stereo.ts). Purely a view aid: it never changes
   *  the molecule, so it isn't undoable and isn't written to project files.
   *  Persisted, like the 3D style preferences. */
  showComputedStereo: boolean;
  toggleComputedStereo: () => void;
  /** When on, the canvas labels each scheme's reactants, products and
   * conditions (see components/Canvas/ReactionRoleOverlay.tsx). A transient
   * view aid like showComputedStereo: not part of the molecule, never
   * persisted, and excluded from exports. */
  showReactionInterpretation: boolean;
  toggleReactionInterpretation: () => void;
  /** Atoms that were just auto-mapped, highlighted briefly on the canvas.
   * The map numbers themselves live on the atoms and persist; this set is
   * only the visual "these are the pairs I found" cue. */
  reactionMapHighlight: Set<string>;
  /** Current on-screen pixel size of the canvas <svg>, kept in sync by MoleculeCanvas via ResizeObserver. */
  canvasSize: { width: number; height: number };

  // --- setters ---
  setTool: (t: ToolId) => void;
  setAtomElement: (e: Element) => void;
  setAtomGroup: (g: string | null) => void;
  setAtomIsotope: (presetId: string | null) => void;
  setAtomReactiveSite: (presetId: string | null) => void;
  setAtomEditTarget: (id: string | null) => void;
  setLabelEditTarget: (id: string | null) => void;
  setHoverAtomId: (id: string | null) => void;
  setHoverBondId: (id: string | null) => void;
  setHoverPoint: (p: Point | null) => void;
  /** Turns keyboard drawing on/off. Enabling seeds the cursor at the centre
   * of the visible canvas when there isn't one already; disabling clears it
   * so a stale crosshair never lingers. */
  setKeyboardDrawing: (on: boolean) => void;
  setKeyboardCursor: (p: Point | null) => void;
  setAtomLabelRevealTargets: (targets: Set<string>) => void;
  setRingTemplateId: (id: string) => void;
  setFunctionalGroupTemplateId: (id: string) => void;
  setFunctionalGroupDesiredAngle: (angle: number | null) => void;
  setFunctionalGroupPendingPlacement: (p: { template: FunctionalGroupTemplate; attachment: FunctionalGroupAttachment; center: Point } | null) => void;
  setSelected: (s: Set<string>) => void;
  setView: (v: ViewTransform | ((v: ViewTransform) => ViewTransform)) => void;
  /** Applies one specific theme and persists it — what the ThemePicker
   *  calls. See toggleTheme for the sequential alternative. */
  setTheme: (theme: Theme) => void;
  /** Embedding API: view-only mode (see `embedReadOnly`). */
  setEmbedReadOnly: (on: boolean) => void;
  /** Steps to the next theme in presentation order, wrapping around. */
  toggleTheme: () => void;
  toggleCanvasBackground: () => void;
  toggleShowGrid: () => void;
  /** Replaces the active tab's page setup. Not undoable: the paper is not
   * part of the drawing's edit history. */
  setPageSetup: (page: PageSetup) => void;
  /** Groups the current atom/annotation/cycle selection. Returns the new
   * group's id, or null when fewer than two objects are selected. */
  groupSelection: () => string | null;
  /** Removes the groups touched by the current selection. Returns how many
   * were removed. */
  ungroupSelection: () => number;
  bringToFront: () => void;
  sendToBack: () => void;
  bringForward: () => void;
  sendBackward: () => void;
  /** Shared implementation for the four restack commands. */
  restackSelection: (mode: RestackMode) => void;
  /** Polite screen-reader message for actions that don't change the
   * structure description (grouping, restacking). */
  announcement: { key: string; params?: Record<string, string | number>; seq: number } | null;
  announce: (key: string, params?: Record<string, string | number>) => void;
  toggleAutoIupacName: () => void;
  toggleLanguage: () => void;
  setSidebarWidth: (w: number) => void;
  setStatus: (s: string) => void;
  setBondPreview: (p: BondPreview | null) => void;
  setAtomMoveAnchor: (a: AtomMoveAnchor | null) => void;
  setChainPreview: (p: ChainPreview | null) => void;
  setMarqueeRect: (r: MarqueeRect | null) => void;
  setLassoPath: (p: Point[] | null) => void;
  /** Handles one atom click while the map-number tool is active — see
   * pendingMapAtom's doc comment for the click/click pairing behavior,
   * and clicking an already-numbered atom clears its number instead. */
  handleMapNumberClick: (atomId: string) => void;
  clearAllMapNumbers: () => void;
  /** Creates reaction schemes from the selected structures and arrows. Returns
   * how many schemes were created (0 when the selection has no usable row). */
  createSchemeFromSelection: () => number;
  /** Draws a whole reaction row from already-resolved components (the
   * name/SMILES resolution and network lookups live in the dialog). Returns
   * the new scheme's id, or null when either side is empty. */
  buildReaction: (input: ReactionBuildInput) => string | null;
  removeScheme: (schemeId: string) => void;
  selectScheme: (schemeId: string) => void;
  /** Tidies one scheme (or the scheme touched by the selection). One undo
   * step for every atom and annotation it moves. */
  cleanReaction: (schemeId?: string, options?: { augmented?: boolean }) => number;
  /** Derives map numbers for a scheme. Returns how many atoms were mapped. */
  mapReactionAtoms: (schemeId?: string) => number;
  clearReactionMap: (schemeId?: string) => void;
  validateReactionMap: (schemeId?: string) => ReactionMapValidation | null;
  /** Creates a live catalytic cycle. Without explicit nodes it uses the
   * connected structures in the current selection; without a centre it
   * centres the ring on those structures. Returns the new cycle's id, or
   * null when there is nothing to place. */
  addCatalyticCycle: (options?: {
    nodes?: string[][];
    centre?: Point;
    radius?: number;
    clockwise?: boolean;
  }) => string | null;
  removeCatalyticCycle: (cycleId: string) => void;
  selectCatalyticCycle: (cycleId: string | null) => void;
  /** Adds one selected structure (or explicit atom list) as a new node. */
  addCycleNode: (cycleId: string, atomIds?: Iterable<string>) => boolean;
  removeCycleNode: (cycleId: string, nodeIndex: number) => void;
  setCycleDirection: (cycleId: string, clockwise?: boolean) => void;
  setCycleScale: (cycleId: string, scale: number) => void;
  setCycleRadius: (cycleId: string, radius: number) => void;
  addCycleSide: (cycleId: string, direction: CycleSide["direction"], angle?: number, label?: string) => string | null;
  removeCycleSide: (cycleId: string, sideId: string) => void;
  attachCycleLabel: (cycleId: string, label: string) => void;
  /** Moves the ring and every atom of its nodes together. */
  moveCatalyticCycle: (cycleId: string, dx: number, dy: number) => void;
  setRotationSession: (s: RotationSession | null) => void;
  /** Rotates the current selection back to its position from the start
   * of the current rotation "streak" (see RotationSession) — a no-op if
   * nothing in this exact selection has an active session, e.g. after a
   * selection change. */
  resetRotation: () => void;
  setContextMenu: (m: { x: number; y: number; atomId: string | null; bondId: string | null } | null) => void;
  setAtomHighlightColor: (id: string, color: string | null) => void;
  /** Sets (or, passed null, clears) Atom.acidBasePKa — the acid–base
   * panel's per-site pKa override. One undo step. */
  setAtomAcidBasePKa: (id: string, pKa: number | null) => void;
  /** Toggles Atom.ignoreValence for one atom — see its doc comment. */
  toggleAtomIgnoreValence: (id: string) => void;
  setBondHighlightColor: (id: string, color: string | null) => void;
  /** Copies the current selection and immediately re-pastes it offset a
   * little down-and-right of the original, selecting the new copy — the
   * one-step "Duplicate" a right-click menu needs, as opposed to
   * copy-then-separately-paste. */
  duplicateSelection: () => void;
  /** Collapses every recognizable abbreviated group in the current
   * selection into a single labeled vertex, one group per connected
   * fragment. Returns how many were collapsed so the UI can report it (and
   * stay silent when there was nothing to do). See model/groupCollapse.ts —
   * matching is by topology *and* implicit-hydrogen count, never by formula. */
  collapseSelectionToGroups: () => number;
  /** Extracts the current atom selection into an R-group definition under
   * `label` (model/rgroups.ts's defineRGroup): the substituent atoms move
   * into the definition in one undo step and the selection clears. No-ops
   * with a status message when nothing is selected or the label isn't an
   * R-shaped placeholder ("R", "R1"…). */
  defineRGroupFromSelection: (label: string) => void;
  /** Forgets every R-group definition in one undo step. Does not restore
   * the substituent atoms — see model/rgroups.ts's clearRGroups. */
  clearRGroups: () => void;
  /** Adds a row to the sheet's reagent table and returns its id. */
  addReagentRow: (partial?: Partial<ReagentRow>) => string;
  /** Patches a row. Numbers are stored as given; the table derives the rest. */
  updateReagentRow: (id: string, patch: Partial<Omit<ReagentRow, "id">>) => void;
  removeReagentRow: (id: string) => void;
  /** Removes the whole table (undoable). */
  clearReagentTable: () => void;
  /** Replaces the whole table in one undoable step — the dialog edits a
   * draft, so a column of typed numbers is one history entry, not one per
   * keystroke. `undefined` removes the table. */
  setReagentTable: (table: ReagentTable | undefined) => void;
  /** Batch size used when no row is marked limiting. */
  setReagentScale: (mmol: number | undefined) => void;
  /** Adds one row per connected structure in the current selection, with
   * formula and MW taken from the drawing. Returns how many were added. */
  addReagentRowsFromSelection: (role?: ReagentRole) => number;
  /** Expands the drawing's defined R placeholders into concrete structures
   * laid out in a grid to the right of the original (model/rgroups.ts's
   * expandGeneric). One undo step; announces the number of copies. No-ops
   * with a status message when nothing is expandable. */
  expandGenericStructure: () => void;
  toggleShowHydrogens: () => void;
  /** See showAromaticityOverlay. */
  toggleAromaticityOverlay: () => void;
  toggleFreeAngle: () => void;
  /** Real structural edit, not a view toggle: on the atom count going up
   * (i.e. hasExplicitHydrogens(molecule) is currently false), adds a real
   * terminal H atom + bond for every implicit hydrogen on every carbon
   * (engine/explicitHydrogens.ts's addExplicitHydrogens) -- otherwise
   * strips them back down (model/molecule.ts's stripExplicitHydrogens).
   * Either direction goes through commit(), so it's a normal undoable
   * edit like drawing or deleting an atom by hand, and shows up in
   * export/formula/valence exactly the same way. There's deliberately no
   * separate boolean tracking "on/off" here -- which direction the next
   * click goes is read straight from the molecule's own current content
   * (see hasExplicitHydrogens), the same way the toggle itself no longer
   * has a hidden state independent of what's actually drawn. */
  toggleExplicitHydrogens: () => void;
  toggleMonochromeAtoms: () => void;
  toggle3DView: () => void;
  setEmbed3DMethod: (method: Embed3DMethod) => void;
  setStructure3DStyle: (style: Structure3DStyle) => void;
  setStructure3DColorScheme: (scheme: Structure3DColorScheme) => void;
  setCanvasSize: (size: { width: number; height: number }) => void;
  selectAll: () => void;
  clearSelection: () => void;

  // --- annotation setters / actions ---
  setSelectedAnnotationIds: (ids: Set<string>) => void;
  setAlignmentGuides: (guides: AlignmentGuide[]) => void;
  setEditingTextId: (id: string | null) => void;
  setArrowVariant: (v: ArrowVariant) => void;
  /** Also arms the curved arrow if a straight variant was selected. */
  setArrowArc: (arc: boolean) => void;
  setArrowBarb: (b: "full" | "single") => void;
  setArrowHeadSize: (s: ArrowHeadSize) => void;
  setArrowDashed: (d: boolean) => void;
  setArrowHeadStyle: (s: ArrowHeadChoice) => void;
  setArrowTailStyle: (s: ArrowTailChoice) => void;
  setArrowShaftStyle: (s: ArrowShaftChoice) => void;
  setArrowPreview: (p: ArrowPreview | null) => void;
  setCyclePreview: (p: { centre: Point; radius: number } | null) => void;
  setBracketPairPreview: (p: ArrowPreview | null) => void;
  setShapePreview: (p: ArrowPreview | null) => void;
  setOrbitalPreview: (p: OrbitalDragPreview | null) => void;
  setTlcPreview: (p: ArrowPreview | null) => void;
  setBracketVariant: (v: BracketVariant) => void;
  setBracketFacing: (f: BracketFacing) => void;
  setShapeVariant: (v: ShapeVariant) => void;
  setShapeFilled: (f: boolean) => void;
  setOrbitalVariant: (v: OrbitalVariant) => void;
  setOrbitalFilled: (f: boolean) => void;
  addTextAnnotation: (p: Point) => string;
  addArrowAnnotation: (p1: Point, p2: Point, variant: ArrowVariant, barb?: "full" | "single", headSize?: ArrowHeadSize, dashed?: boolean, headStyle?: ArrowAnnotation["headStyle"], tailStyle?: ArrowAnnotation["tailStyle"], shaftStyle?: ArrowAnnotation["shaftStyle"], arc?: boolean) => string;
  addBracketAnnotation: (p: Point, variant: BracketVariant, facing: BracketFacing) => string;
  addBracketPair: (corner1: Point, corner2: Point, variant: BracketVariant) => { openId: string; closeId: string };
  /** Places a graphics-primitive shape (rectangle/ellipse/line) from the
   * dragged rectangle's corners. A near-zero drag falls back to a sensible
   * default (like the arrow/bracket tools) instead of a degenerate sliver. */
  addShapeAnnotation: (corner1: Point, corner2: Point, variant: ShapeVariant, filled: boolean) => string;
  /** Places an orbital from the drag vector: nucleus at `center`, size and
   * axis from the vector to `point` (a near-zero drag falls back to the
   * default size/axis, like the arrow tool). */
  addOrbitalAnnotation: (center: Point, point: Point, variant: OrbitalVariant, filled: boolean) => string;
  /** Places a TLC plate from the dragged rectangle's corners; a near-zero
   * drag falls back to a default portrait plate. */
  addTlcPlate: (corner1: Point, corner2: Point) => string;
  /** Adds a spot at the given point inside the plate (fractional coords);
   * returns the spot or null if the point is outside the plate. */
  addTlcSpot: (id: string, p: Point) => TlcSpot | null;
  /** Removes the spot nearest to `p` (within a small grab radius); returns
   * true when a spot was removed. */
  removeNearestTlcSpot: (id: string, p: Point) => boolean;
  /** Removes one spot by index (the per-spot × button and Shift+click on a
   * spot both use this); returns true when a spot was removed. */
  removeTlcSpot: (id: string, spotIndex: number) => boolean;
  /** Moves an existing spot to canvas point `p` (fractional coords recomputed
   * and clamped to the plate); used to drag a spotted sample around. */
  moveTlcSpot: (id: string, spotIndex: number, p: Point) => void;
  /** The "wrap this in [ ]^charge" convenience for coordination complexes
   * / polyatomic ions: an open+close square bracket pair sized around
   * atomIds' current positions, plus an empty, immediately-editable text
   * label at the close bracket's top-right corner for the charge (e.g.
   * type "3+"). One undo step; null if atomIds is empty. See its
   * implementation for why this needed its own action rather than just
   * composing addBracketPair + addTextAnnotation from a caller. */
  addChargeBracket: (atomIds: Iterable<string>) => { openId: string; closeId: string; labelId: string } | null;
  /**
   * Creates an S-group (ChemDraw polymer/mixture bracket) around `atomIds`.
   * Unless `bracketAnnotationIds` names existing bracket glyphs, a square
   * open+close pair is placed around the selection's bounding box in the
   * same undo step. Returns the new group's id, or null if no atom survived.
   */
  createSGroup: (
    atomIds: Iterable<string>,
    type: SGroupType,
    opts?: {
      subscript?: string;
      label?: string;
      bracketAnnotationIds?: string[];
      bracketVariant?: BracketVariant;
    },
  ) => string | null;
  /** Edits the fields the info panel exposes. Empty strings clear optional
   * fields (repeat count / label). */
  updateSGroup: (id: string, patch: { type?: SGroupType; subscript?: string; label?: string }) => void;
  /** Removes the group metadata only; its brackets stay on the drawing as
   * ordinary annotations. */
  deleteSGroup: (id: string) => void;
  /** Adds the current atom selection to an existing group. */
  addSelectionToSGroup: (id: string) => void;
  /** Removes the current atom selection from a group; an empty group is
   * deleted. */
  removeSelectionFromSGroup: (id: string) => void;
  /** Adds a haptic (\u03b7) bond if the selection resolves to one metal atom +
   * \u22652 ligand atoms and none exists between them yet, or removes it if one
   * already does \u2014 see model/molecule.ts's resolveHapticSelection and
   * findHapticBond for the exact rule. False if the selection doesn't
   * resolve at all (nothing was done). */
  toggleHapticBond: (atomIds: Iterable<string>) => boolean;
  /** Toggles the inscribed-circle display for the ring at atomIds: adds
   * one if this exact ring doesn't have it yet, removes it if it does.
   * Purely a rendering choice (see AromaticRingDisplay's own doc
   * comment) -- callers are expected to have already confirmed the ring
   * is eligible (see engine/aromaticRings.ts's resolveEligibleRingForBond),
   * since this just records the toggle for whatever atom set it's given. */
  toggleAromaticRingDisplay: (atomIds: string[]) => void;
  addPlusAnnotation: (p: Point) => string;
  addReagentText: () => string | null;
  updateTextHtml: (id: string, html: string) => void;
  updateTextSize: (id: string, width: number, height: number) => void;
  updateTextFontSize: (id: string, fontSize: number) => void;
  stepTextFontSize: (id: string, delta: number) => void;
  updateBracketSize: (id: string, width: number, height: number) => void;
  setBracketStyleOf: (id: string, variant: BracketVariant, facing: BracketFacing) => void;
  updateShapeSize: (id: string, width: number, height: number) => void;
  updateTlcSize: (id: string, width: number, height: number) => void;
  setShapeStyleOf: (id: string, variant: ShapeVariant, filled: boolean) => void;
  /** Live rotate/resize of an orbital: `size` is the lobe length, `angle`
   * the axis in degrees (both clamped); committed by the view's checkpoint. */
  updateOrbitalTransformTransient: (id: string, size: number, angle: number) => void;
  setOrbitalStyleOf: (id: string, variant: OrbitalVariant, filled: boolean) => void;
  moveAnnotationTransient: (id: string, p: Point) => void;
  moveAnnotationsTransient: (origins: Record<string, Annotation>, dx: number, dy: number) => void;
  updateArrowEndpointTransient: (id: string, which: "start" | "end", p: Point) => void;
  updateArrowCurvatureTransient: (id: string, curvature: number) => void;
  setArrowVariantOf: (id: string, variant: ArrowVariant) => void;
  /** Also turns a straight arrow into a curved one. */
  setArrowArcOf: (id: string, arc: boolean) => void;
  setArrowBarbOf: (id: string, barb: "full" | "single") => void;
  setArrowHeadSizeOf: (id: string, headSize: ArrowHeadSize) => void;
  setArrowDashedOf: (id: string, dashed: boolean) => void;
  setArrowHeadStyleOf: (id: string, style: ArrowHeadChoice) => void;
  setArrowTailStyleOf: (id: string, style: ArrowTailChoice) => void;
  setArrowShaftStyleOf: (id: string, style: ArrowShaftChoice) => void;
  deleteAnnotation: (id: string) => void;
  deleteAnnotations: (ids: Set<string>) => void;
  snapshotBefore: () => Snapshot;

  // --- structural actions (committed to history) ---
  addAtom: (p: Point, element: Element, group?: string, isotope?: number) => string;
  /**
   * Places an atom and, when `fromAtomId` points at an existing atom,
   * draws a bond from it in the same commit — the keyboard cursor's
   * equivalent of dragging out with the atom tool. One undo step either way.
   * `bond` carries the new bond's attributes so the bond tools can use this
   * same single-commit path (atom + bond + "clean as I draw" polish) instead
   * of a bare addAtom/addBond pair that polish can never see.
   */
  addAtomWithBond: (
    p: Point,
    element: Element,
    fromAtomId: string | null,
    group?: string,
    isotope?: number,
    bond?: { order?: BondOrder; stereo?: BondStereo; dative?: boolean }
  ) => string;
  /** Places a new atom with a whole REACTIVE_SITE_PRESETS entry applied
   * (label, charge, lone pairs) in one commit/undo step. */
  addReactiveSiteAtom: (p: Point, presetId: string) => string | null;
  /** Same as addReactiveSiteAtom, plus an optional bond from an existing
   * atom, committed together. */
  addReactiveSiteAtomWithBond: (p: Point, presetId: string, fromAtomId: string | null) => string | null;
  addBond: (a1: string, a2: string, order?: BondOrder, stereo?: BondStereo, dative?: boolean) => void;
  /** Phase-10 "Flatten to 2D": replaces the drawn atoms' positions with the
   * 3D panel's current geometry projected onto the canvas plane (one undo
   * step). Only ids present in the molecule move — a stale 3D mapping for
   * atoms that were since deleted is ignored. */
  applyFlatCoordinates: (moves: Record<string, Point>) => void;
  /**
   * Adds a whole carbon chain in one undo step. If `fromAtomId` is null, a
   * fresh unbonded carbon is first created at `anchor` (this alone is what
   * a plain click with the chain tool does, `points` empty); each point in
   * `points` then becomes a new carbon bonded to the previous one, in
   * order. See the chain tool in useCanvasInteractions.ts.
   */
  addChain: (fromAtomId: string | null, anchor: Point, points: Point[]) => void;
  setAtomElementOf: (id: string, element: Element) => void;
  setAtomGroupOf: (id: string, group: string) => void;
  setAtomReactiveSiteOf: (id: string, presetId: string) => void;
  /** Parses free-typed text (model/atomLabelParser.ts) and applies
   * whichever result it resolves to — a real element, a preset group, a
   * custom condensed formula, or a generic placeholder label. Invalid
   * input leaves the atom untouched and sets a status message instead. */
  setAtomLabelOf: (id: string, raw: string) => void;
  setAtomIsotopeOf: (id: string, presetId: string) => void;
  clearAtomIsotopeOf: (id: string) => void;
  cycleAtomStereoLabel: (id: string) => void;
  setAtomCharge: (id: string, delta: number) => void;
  setAtomChargeOffset: (id: string, dx: number, dy: number) => void;
  setLonePairOffset: (id: string, index: number, x: number, y: number) => void;
  clearLonePairOffset: (id: string, index: number) => void;
  setAtomRadicalOffset: (id: string, dx: number, dy: number) => void;
  setAtomStereoLabelOffset: (id: string, dx: number, dy: number) => void;
  setAtomMapNumberOffset: (id: string, dx: number, dy: number) => void;
  cycleAtomLonePairs: (id: string) => void;
  toggleAtomRadical: (id: string) => void;
  setBondOrder: (id: string, order: BondOrder) => void;
  setBondStereo: (id: string, stereo: BondStereo) => void;
  setBondDative: (id: string, dative: boolean) => void;
  /** Applies (color) or clears (null) an emphasis color across the
   * current selection — every selected atom, plus every bond whose both
   * endpoints are selected. No-op with nothing selected. */
  highlightSelection: (color: string | null) => void;
  /**
   * Toggles Atom.ignoreValence across the whole selection as ONE undo step.
   *
   * The per-atom toggleAtomIgnoreValence is still what the context menu uses,
   * since it knows exactly which atom was under the cursor. This exists for
   * the mobile toolbar, which has no cursor: there, the selection is the only
   * sensible target, and applying it atom-by-atom would push one undo entry
   * per atom for what the user thinks of as a single action.
   *
   * The new value is decided from the FIRST selected atom and applied to all
   * of them, so a mixed selection resolves predictably (toggling makes
   * everything match the first atom) rather than flipping each atom
   * independently and leaving a mess.
   */
  toggleIgnoreValenceForSelection: () => void;
  /** Swaps a wedge/dash bond's narrow and wide ends in place. */
  flipBondDirection: (id: string) => void;
  cycleDoubleBondSide: (id: string) => void;
  deleteAtom: (id: string) => void;
  deleteBond: (id: string) => void;
  /**
   * Same deletions as deleteAtom/deleteBond, but without pushing an undo
   * step each time — for the erase tool's click-and-drag, which erases
   * everything under the cursor as you drag and should undo as one single
   * stroke (via commitCheckpoint), not one step per atom/bond touched. See
   * moveAtomsTransient for the same pattern applied to dragging atoms.
   */
  deleteAtomTransient: (id: string) => void;
  deleteBondTransient: (id: string) => void;
  deleteSelection: () => void;
  placeRing: (template: RingTemplate, center: Point, attachment: RingAttachment) => void;
  placeFunctionalGroup: (template: FunctionalGroupTemplate, center: Point, attachment: FunctionalGroupAttachment) => void;
  loadMolecule: (mol: Molecule) => void;
  /** Reopens a full saved project — every tab it had, unlike loadMolecule
   * which is also used for PubChem imports that intentionally only ever
   * bring in a molecule into the current tab. See io/project.ts. */
  loadProject: (data: { activeTabId: string; tabs: SavedTab[] }) => void;
  /** Brings in an imported MOL/CDXML molecule as a brand-new tab instead of
   * overwriting whatever's in the current one — used by the toolbar Import
   * button, so importing a file never destroys the active drawing. CDXML
   * files can also carry arrows/text/brackets around the molecule; those
   * come in through the optional `annotations` record (already sanitized
   * and id-fresh — minted through nextId() during parsing, same as the
   * molecule's own ids, so no reserveIds() dance is needed here, unlike
   * the project-restore paths which install ids verbatim). CDXML imports
   * also pass the file's own `page` setup so its paper size/bond length
   * survives the trip. */
  importMoleculeAsNewTab: (mol: Molecule, title?: string, annotations?: Record<string, Annotation>, page?: PageSetup) => void;
  /** Brings in a full saved .enlacecraft project as additional new tabs
   * alongside whatever tabs already exist, instead of replacing them —
   * used by the toolbar Import button. */
  importProjectAsNewTabs: (data: { activeTabId: string; tabs: SavedTab[] }) => void;
  /** Assembles every tab's current data (the active tab's from the live
   * top-level fields, everything else from tabDocuments) for "Save
   * project" to write out — see io/project.ts. */
  getAllTabsForSave: () => SavedTab[];
  /** Adds a new, blank tab and switches to it. */
  addTab: () => void;
  /** Switches to a tab that already exists (a no-op if `id` isn't one of `tabs`). */
  switchToTab: (id: string) => void;
  /** Closes a tab. Refuses to close the last remaining one — there must
   * always be something to draw on — so callers should hide/disable the
   * close affordance when `tabs.length <= 1`. Closing the active tab
   * switches to a neighbor first. Doesn't ask for confirmation itself;
   * that's on the caller (TabBar), the same way ClearDrawingButton owns
   * its own confirmation rather than the store deciding when to prompt. */
  closeTab: (id: string) => void;
  renameTab: (id: string, title: string) => void;
  importCompound: (mol: Molecule) => void;
  pasteFragment: (fragment: { molecule: Molecule; annotations: Annotation[] }) => void;
  userTemplates: UserTemplate[];
  /** See detectHasSeenOnboarding — whether the first-run welcome tour has
   * already been shown (and dismissed/completed) at least once. */
  hasSeenOnboarding: boolean;
  markOnboardingSeen: () => void;
  /** Whether the one-line "try this" hint above the canvas has been
   * dismissed. Separate from the welcome tour so it survives a tour replay
   * and existing users still see it once after upgrading. */
  canvasTipDismissed: boolean;
  dismissCanvasTip: () => void;
  /** Extracts whatever's currently selected (atoms + any selected
   * annotations) into a new saved template under the given name. A no-op
   * if nothing's selected. */
  saveUserTemplate: (label: string) => void;
  deleteUserTemplate: (id: string) => void;
  /** Merges templates from an imported .enlacebookmarks file (see
   * io/templateBookmarks.ts) into the saved list — always additive
   * (fresh ids per addImportedUserTemplates), never overwrites. */
  importUserTemplates: (templates: UserTemplate[]) => void;
  rotateSelection: (deltaDeg: number) => void;
  /** Mirrors the current selection — or the whole molecule when nothing is
   * selected, matching rotateSelection's fallback — across the bounding-box
   * centre of that set. */
  mirrorSelection: (axis: M.MirrorAxis) => void;
  alignSelection: (mode: M.AlignMode) => void;
  distributeSelection: (axis: M.DistributeAxis) => void;
  /** Pulls apart connected structures whose bounding boxes overlap — the
   * case a merge/import can create. A no-op when nothing overlaps. */
  separateOverlappingStructures: () => void;
  cleanUpSelection: () => void;
  clear: () => void;
  /** Resets pan/zoom — to the app's default starting view when the canvas
   * is empty, or fit-and-centered on whatever's actually drawn otherwise.
   * Doesn't touch the molecule/annotations themselves; see clear() for
   * that. */
  resetView: () => void;
  /** Whether the *active tab* has changed since its last "clean" point
   * (page load, Clear, or opening/saving a .enlacecraft project file).
   * Inactive tabs track the same thing in their own tabDocuments entry.
   * App.tsx's close/reload warning (and Electron's) checks both — this
   * alone, plus every tabDocuments entry, since either can be dirty. */
  hasUnsavedChanges: boolean;
  /** Marks the active tab AND every other tab as saved (called after a
   * successful "Save project", which writes out all of them at once). */
  markProjectSaved: () => void;
  /** Display-only name of the file this project was last saved to or opened
   * from, or null while it's unsaved. Purely so the UI can say "Saving to
   * X.enlacecraft" and confirm Save is going where the user thinks.
   *
   * NOT the authority on where a save lands. In the desktop build the main
   * process keeps its own record of the path it handed out from a dialog (see
   * electron/security.cjs's createProjectSaveTarget) and a plain Save is
   * written there; this is just what the renderer happens to know, kept in
   * step with it for display. Session-scoped and never persisted, so a
   * launch always starts needing a Save As. */
  projectFileName: string | null;
  setProjectFileName: (name: string | null) => void;

  // --- drag support (position updates without spamming history) ---
  moveAtomsTransient: (moves: Record<string, Point>) => void;
  /** Same transient contract as moveAtomsTransient, for dragging a whole
   * catalytic cycle: the ring's centre and its node atoms move together. */
  moveCatalyticCycleTransient: (cycleId: string, centre: Point, moves: Record<string, Point>) => void;
  /** Transient radius update while the scale handle is dragged. */
  setCycleRadiusTransient: (cycleId: string, radius: number) => void;
  commitCheckpoint: (before: Snapshot) => void;

  // --- history ---
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
}

/**
 * Every id a set of project documents already occupies: atoms, bonds, haptics,
 * ring displays and annotations across all tabs.
 *
 * Collected purely to feed reserveIds - see its doc comment for why a restore
 * has to do this. Iterating documents rather than just the active one because
 * a background tab's atoms get switched into and then added to.
 */
function idsUsedByDocuments(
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

export const useMoleculeStore = create<MoleculeStore>((set, get) => {
  /**
   * "Clean as I draw" polish, applied INSIDE the drawing stroke's own
   * commit so one stroke stays one undo step. The id set passed here is the
   * stroke's new atoms PLUS the existing atoms they attach to: clean2d pins
   * a component's boundary atoms (or, for a lone anchor with no other
   * bonds, seeds the BFS at the first id), so only the new atoms ever move
   * and polishing can never rearrange existing work; the engine's own
   * stereo anchoring keeps a placed wedge/dash untouched. Passing only the
   * new atoms would make each one a singleton, self-boundary component
   * pinned exactly where it landed — a silent no-op. Off by default (see
   * cleanAsIdraw).
   */
  const polishDrawn = (mol: Molecule, ids: string[]): Molecule => {
    if (!get().cleanAsIdraw || ids.length === 0) return mol;
    return cleanStructure2D(mol, ids).mol;
  };

  /** Applies a structural edit, pushing the previous state onto the undo stack. */
  const commit = (mutate: (mol: Molecule) => Molecule) => {
    if (get().embedReadOnly) return;
    set((s) => {
      const next = mutate(s.molecule);
      if (next === s.molecule) return s;
      const groups = pruneObjectGroups(s.groups, next, s.annotations) ?? [];
      return {
        molecule: next,
        ...(groups === s.groups ? {} : { groups }),
        past: [...s.past, { molecule: s.molecule, annotations: s.annotations, groups: s.groups }].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      };
    });
  };

  /**
   * Applies an edit that changes both the molecule and the annotations map
   * as one undo step. Rotate/mirror (which move grouped annotations with
   * their atoms) and group/restack (which edit neither) need this; the
   * separate commit/commitAnnotations helpers would otherwise create two
   * history entries or leave the other half stale.
   */
  const commitDocument = (
    mutate: (mol: Molecule, anns: Record<string, Annotation>) => { molecule: Molecule; annotations: Record<string, Annotation> }
  ) => {
    if (get().embedReadOnly) return;
    set((s) => {
      const next = mutate(s.molecule, s.annotations);
      if (next.molecule === s.molecule && next.annotations === s.annotations) return s;
      const groups = pruneObjectGroups(s.groups, next.molecule, next.annotations) ?? [];
      return {
        molecule: next.molecule,
        annotations: next.annotations,
        ...(groups === s.groups ? {} : { groups }),
        past: [...s.past, { molecule: s.molecule, annotations: s.annotations, groups: s.groups }].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      };
    });
  };

  /** Same as `commit`, but for the annotations map (arrows/text boxes). */
  /**
   * Why the live annotation mutators set hasUnsavedChanges without committing.
   *
   * updateTextHtml, updateTextSize, moveAnnotationTransient and friends fire per
   * keystroke while typing into a reagent box and per pointermove while dragging
   * a text box. An undo checkpoint each time would flood the history, so undo
   * integrity is handled separately: snapshotBefore() on interaction start, then
   * commitCheckpoint() on blur/pointerup (see TextAnnotationView).
   *
   * The dirty flag asks a different question - "does unsaved work exist?" - and
   * it simply was not being answered by these five. Typing "conc. H2SO4, 80 C"
   * into a text box and closing the tab inside the autosave debounce produced no
   * dirty dot and no beforeunload prompt, so the text was lost with nothing
   * warning about it. Structurally identical edits at least triggered the prompt;
   * annotation-only edits got nothing.
   *
   * So they set the flag and skip commitAnnotations. hasUnsavedChanges is
   * cleared by markProjectSaved, not by undo, so staying true is correct.
   */

  const commitAnnotations = (mutate: (anns: Record<string, Annotation>) => Record<string, Annotation>) => {
    if (get().embedReadOnly) return;
    set((s) => {
      const next = mutate(s.annotations);
      if (next === s.annotations) return s;
      // A scheme's arrow ids point into this map, so deleting an arrow has
      // to drop the reference in the same undo step — otherwise a later
      // save writes a step pointing at an annotation that no longer exists.
      // S-groups name their bracket glyphs the same way.
      const schemes = pruneSchemeArrowIds(s.molecule.schemes, next);
      const sgroups = pruneSGroupAnnotationIds(s.molecule.sgroups, next);
      let molecule = s.molecule;
      if (schemes !== s.molecule.schemes || sgroups !== s.molecule.sgroups) {
        molecule = { ...s.molecule };
        if (schemes) molecule.schemes = schemes;
        else delete molecule.schemes;
        if (sgroups) molecule.sgroups = sgroups;
        else delete molecule.sgroups;
      }
      const groups = pruneObjectGroups(s.groups, molecule, next) ?? [];
      return {
        ...(molecule === s.molecule ? {} : { molecule }),
        annotations: next,
        ...(groups === s.groups ? {} : { groups }),
        past: [...s.past, { molecule: s.molecule, annotations: s.annotations, groups: s.groups }].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      };
    });
  };

  /** Tab titles default to "Tab N"; N counts up from however many tabs
   * have ever existed this session (not the current tab count), so
   * closing "Tab 2" and adding a new one doesn't confusingly reuse the
   * name of a tab that's still open elsewhere. */
  let tabNumberCounter = 1;

  /** Packages the active tab's live top-level fields into the same shape
   * tabDocuments stores inactive tabs in — used when a tab stops being
   * active (see addTab/switchToTab/closeTab). */
  const snapshotActiveDocument = (s: MoleculeStore): TabDocument => ({
    molecule: s.molecule,
    annotations: s.annotations,
    groups: s.groups,
    view: s.view,
    page: s.page,
    past: s.past,
    future: s.future,
    hasUnsavedChanges: s.hasUnsavedChanges,
  });

  /** Selection/hover/in-progress-edit state is inherently tied to whatever
   * tab it was set in (it's all atom/annotation ids, or a preview anchored
   * to one) — carrying it across a tab switch would either point at
   * nothing or, worse, at a same-numbered id that means something
   * different in the new tab. Every tab switch clears all of it. */
  const transientResetFields = () => ({
    selected: new Set<string>(),
    selectedAnnotationIds: new Set<string>(),
    selectedCycleId: null,
    hoverAtomId: null,
    hoverBondId: null,
    hoverPoint: null,
    keyboardDrawing: false,
    keyboardCursor: null,
    atomEditTarget: null,
    labelEditTarget: null,
    editingTextId: null,
    atomLabelRevealTargets: new Set<string>(),
    bondPreview: null,
    atomMoveAnchor: null,
    arrowPreview: null,
    cyclePreview: null,
    // The 3D<->2D atom link is a transient view link like the rest of these:
    // it points at an atom id in one specific drawing, so carrying it across
    // a tab switch would point at nothing (or, worse, at an unrelated atom
    // that happens to share the id).
    linkedAtomId: null,
  });

  /** Resolves the cycle a cycle action should operate on, mirroring
   * findSchemeForAction: explicit id, then the selected cycle, then a cycle
   * containing a selected atom, then the first cycle. */
  const findCycleForAction = (cycleId?: string): CatalyticCycle | null => {
    const s = get();
    const cycles = s.molecule.cycles ?? [];
    if (cycleId) return cycles.find((cycle) => cycle.id === cycleId) ?? null;
    if (s.selectedCycleId) {
      const found = cycles.find((cycle) => cycle.id === s.selectedCycleId);
      if (found) return found;
    }
    for (const id of s.selected) {
      const found = cycles.find((cycle) => cycle.nodes.some((node) => node.includes(id)));
      if (found) return found;
    }
    return cycles[0] ?? null;
  };

  /** Resolves the scheme a reaction action should operate on: an explicit id
   * when the caller has one (the info panel does), otherwise the scheme that
   * contains the current selection, otherwise the first scheme. */
  const findSchemeForAction = (schemeId?: string) => {
    const s = get();
    const schemes = s.molecule.schemes ?? [];
    if (schemeId) return schemes.find((scheme) => scheme.id === schemeId) ?? null;
    for (const id of s.selected) {
      const found = findSchemeForAtom(s.molecule, id);
      if (found) return found;
    }
    for (const id of s.selectedAnnotationIds) {
      const found = findSchemeForAnnotation(s.molecule, id);
      if (found) return found;
    }
    return schemes[0] ?? null;
  };

  return {
    molecule: M.emptyMolecule(),
    past: [],
    hasUnsavedChanges: false,
    future: [],

    tabs: [{ id: INITIAL_TAB_ID, title: translate(detectInitialLanguage(), "tab.defaultTitle", { n: 1 }) }],
    activeTabId: INITIAL_TAB_ID,
    embedReadOnly: false,
    tabDocuments: {},

    annotations: {},
    selectedAnnotationIds: new Set(),
    selectedCycleId: null,
    alignmentGuides: [],
    editingTextId: null,
    arrowVariant: "forward",
    arrowBarb: "full",
    arrowHeadSize: "medium",
    arrowArc: false,
    arrowDashed: false,
    arrowHeadStyle: "auto",
    arrowTailStyle: "auto",
    arrowShaftStyle: "auto",
    arrowPreview: null,
    cyclePreview: null,
    bracketPairPreview: null,
    shapePreview: null,
    orbitalPreview: null,
    tlcPreview: null,
    bracketVariant: "paren",
    bracketFacing: "open",
    shapeVariant: "rectangle",
    shapeFilled: false,
    orbitalVariant: "p",
    orbitalFilled: false,

    tool: "select",
    atomElement: "C",
    atomGroup: null,
    atomIsotope: null,
    atomReactiveSite: null,
    atomEditTarget: null,
    labelEditTarget: null,
    hoverAtomId: null,
    hoverBondId: null,
    hoverPoint: null,
    keyboardDrawing: false,
    keyboardCursor: null,
    atomLabelRevealTargets: new Set(),
    ringTemplateId: "benzene",
    functionalGroupTemplateId: "carboxylic-acid",
    functionalGroupDesiredAngle: null,
    functionalGroupPendingPlacement: null,
    selected: new Set(),
    view: { scale: 1, tx: 0, ty: 0 },
    page: defaultPageSetup(),
    groups: [],
    theme: detectInitialTheme(),
    // Plain white canvas (screenshot-ready) until someone picks otherwise;
    // "theme" restores the normal themed background + grid. Persisted — see
    // detectInitialCanvasBackground.
    canvasBackground: detectInitialCanvasBackground(),
    showGrid: false,
    showRulers: false,
    showCrosshair: false,
    showPageOutline: false,
    fitExportsToPage: detectStoredBooleanPreference(FIT_EXPORTS_STORAGE_KEY, false),
    rulerUnit: "mm",
    fixedBondLength: false,
    fixedAngle: false,
    cleanAsIdraw: detectStoredBooleanPreference(CLEAN_AS_I_DRAW_STORAGE_KEY, false),
    announcement: null,
    autoIupacName: detectAutoIupacName(),
    language: detectInitialLanguage(),
    sidebarWidth: detectInitialSidebarWidth(),
    userTemplates: loadUserTemplates(),
    hasSeenOnboarding: detectHasSeenOnboarding(),
    canvasTipDismissed: detectCanvasTipDismissed(),
    status: "status.ready",
    bondPreview: null,
    atomMoveAnchor: null,
    chainPreview: null,
    marqueeRect: null,
    lassoPath: null,
    pendingMapAtom: null,
    rotationSession: null,
    contextMenu: null,
    showHydrogens: false,
    showAromaticityOverlay: false,
  freeAngle: false,
    snapAngleDegrees: detectSnapAngle(),
    monochromeAtoms: true,
    show3DView: false,
    linkedAtomId: null,
    projectFileName: null,
    embed3DMethod: "quick",
    structure3DStyle: detectStoredPreference(STRUCTURE3D_STYLE_STORAGE_KEY, STRUCTURE3D_STYLES.map((s) => s.id), "ball-and-stick"),
    structure3DColorScheme: detectStoredPreference(STRUCTURE3D_COLOR_STORAGE_KEY, STRUCTURE3D_COLOR_SCHEMES, "element"),
    structure3DSurface: detectStoredPreference(STRUCTURE3D_SURFACE_STORAGE_KEY, STRUCTURE3D_SURFACES, "none"),
    structure3DSurfaceOpacity: detectStoredNumberPreference(
      STRUCTURE3D_SURFACE_OPACITY_STORAGE_KEY,
      MIN_STRUCTURE3D_SURFACE_OPACITY,
      MAX_STRUCTURE3D_SURFACE_OPACITY,
      DEFAULT_STRUCTURE3D_SURFACE_OPACITY
    ),
    showComputedStereo: detectStoredBooleanPreference(COMPUTED_STEREO_STORAGE_KEY, false),
    showReactionInterpretation: false,
    reactionMapHighlight: new Set<string>(),
    canvasSize: { width: 800, height: 600 },

    setTool: (t) => set((s) => ({ tool: t, pendingMapAtom: s.tool === "map-number" && t !== "map-number" ? null : s.pendingMapAtom })),
    setAtomElement: (e) => set({ atomElement: e, atomGroup: null, atomIsotope: null, atomReactiveSite: null }),
    setAtomGroup: (g) => set({ atomGroup: g, atomIsotope: null, atomReactiveSite: null }),
    setAtomIsotope: (presetId) => set({ atomIsotope: presetId, atomGroup: null, atomReactiveSite: null }),
    setAtomReactiveSite: (presetId) => set({ atomReactiveSite: presetId, atomGroup: null, atomIsotope: null }),
    setAtomEditTarget: (id) => set({ atomEditTarget: id }),
    setLabelEditTarget: (id) => set({ labelEditTarget: id }),
    // Hover state updates fire per pointer-move, so each setter bails when
    // the value is unchanged (same coordinates / same id). Returning the
    // state object itself keeps zustand from notifying subscribers at all —
    // without the guard every mouse move allocated a fresh point/id and
    // re-rendered every subscriber (the canvas shell, rulers) even when
    // nothing visible moved.
    setHoverAtomId: (id) => set((s) => (s.hoverAtomId === id ? s : { hoverAtomId: id })),
    setHoverBondId: (id) => set((s) => (s.hoverBondId === id ? s : { hoverBondId: id })),
    setHoverPoint: (p) =>
      set((s) => (p && s.hoverPoint && s.hoverPoint.x === p.x && s.hoverPoint.y === p.y ? s : { hoverPoint: p })),
    setKeyboardDrawing: (on) =>
      set((s) => ({
        keyboardDrawing: on,
        keyboardCursor: on
          ? s.keyboardCursor ?? {
              x: (s.canvasSize.width / 2 - s.view.tx) / s.view.scale,
              y: (s.canvasSize.height / 2 - s.view.ty) / s.view.scale,
            }
          : null,
        status: on ? "status.keyboardOn" : "status.keyboardOff",
      })),
    setKeyboardCursor: (p) => set({ keyboardCursor: p }),
    setAtomLabelRevealTargets: (targets) => set({ atomLabelRevealTargets: targets }),
    setRingTemplateId: (id) => set({ ringTemplateId: id }),
    setFunctionalGroupTemplateId: (id) => set({ functionalGroupTemplateId: id, functionalGroupDesiredAngle: null }),
    setFunctionalGroupDesiredAngle: (angle) => set({ functionalGroupDesiredAngle: angle }),
    setFunctionalGroupPendingPlacement: (p) => set({ functionalGroupPendingPlacement: p }),
    setSelected: (atoms) =>
      set((s) => {
        // Selecting any member of a group selects the whole group, so a
        // click can never leave a group half-selected and dragging it can
        // never tear it apart. An empty set is a plain deselect.
        if (atoms.size === 0) return { selected: atoms };
        const expanded = expandGroupSelection(s.groups, atoms, [], []);
        return {
          selected: expanded.atomIds,
          selectedAnnotationIds: expanded.annotationIds.size > 0 ? expanded.annotationIds : s.selectedAnnotationIds,
          selectedCycleId: expanded.cycleIds.size === 1 ? [...expanded.cycleIds][0] : s.selectedCycleId,
        };
      }),
    setView: (v) => set((s) => ({ view: typeof v === "function" ? v(s.view) : v })),
    toggleTheme: () => set((s) => persistTheme(nextTheme(s.theme))),
    setTheme: (theme) => set(() => persistTheme(theme)),
    setEmbedReadOnly: (on) => set({ embedReadOnly: on, selected: new Set(), selectedAnnotationIds: new Set() }),
    toggleCanvasBackground: () => set((s) => persistCanvasBackground(s.canvasBackground === "white" ? "theme" : "white")),
    toggleShowGrid: () => set((s) => ({ showGrid: !s.showGrid })),
    toggleShowRulers: () => set((s) => ({ showRulers: !s.showRulers })),
    toggleShowCrosshair: () => set((s) => ({ showCrosshair: !s.showCrosshair })),
    toggleShowPageOutline: () => set((s) => ({ showPageOutline: !s.showPageOutline })),
    toggleFitExportsToPage: () =>
      set((s) => {
        const fitExportsToPage = !s.fitExportsToPage;
        try {
          localStorage.setItem(FIT_EXPORTS_STORAGE_KEY, fitExportsToPage ? "1" : "0");
        } catch {
          // localStorage unavailable — persistence is a nicety, not a requirement
        }
        return { fitExportsToPage };
      }),
    setRulerUnit: (unit) => set({ rulerUnit: unit }),
    toggleFixedBondLength: () => set((s) => ({ fixedBondLength: !s.fixedBondLength })),
    toggleFixedAngle: () => set((s) => ({ fixedAngle: !s.fixedAngle })),
    toggleCleanAsIdraw: () =>
      set((s) => {
        const cleanAsIdraw = !s.cleanAsIdraw;
        try {
          localStorage.setItem(CLEAN_AS_I_DRAW_STORAGE_KEY, cleanAsIdraw ? "1" : "0");
        } catch {
          // localStorage unavailable — persistence is a nicety, not a requirement
        }
        return { cleanAsIdraw, status: cleanAsIdraw ? "status.cleanAsIdrawOn" : "status.cleanAsIdrawOff" };
      }),
    setPageSetup: (page) => set({ page, hasUnsavedChanges: true }),
    announce: (key, params) =>
      set((s) => ({ announcement: { key, params, seq: (s.announcement?.seq ?? 0) + 1 } })),
    toggleAutoIupacName: () =>
      set((s) => {
        const next = !s.autoIupacName;
        try {
          localStorage.setItem(AUTO_IUPAC_STORAGE_KEY, next ? "1" : "0");
        } catch {
          // localStorage unavailable — persistence is a nicety, not a requirement
        }
        return { autoIupacName: next };
      }),
    toggleLanguage: () =>
      set((s) => {
        const next: Lang = s.language === "en" ? "es" : "en";
        try {
          localStorage.setItem(LANG_STORAGE_KEY, next);
        } catch {
          // ignore — persistence is a nicety, not a requirement
        }
        return { language: next };
      }),
    setSidebarWidth: (w) => {
      const clamped = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(w)));
      try {
        localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped));
      } catch {
        // ignore — persistence is a nicety, not a requirement
      }
      set({ sidebarWidth: clamped });
    },
    setStatus: (s) => set({ status: s }),
    setBondPreview: (p) => set({ bondPreview: p }),
    setAtomMoveAnchor: (a) => set({ atomMoveAnchor: a }),
    setChainPreview: (p) => set({ chainPreview: p }),
    setMarqueeRect: (r) => set({ marqueeRect: r }),
    setLassoPath: (p) => set({ lassoPath: p }),
    handleMapNumberClick: (atomId) => {
      const { molecule, pendingMapAtom } = get();
      const atom = molecule.atoms[atomId];
      if (!atom) return;
      if (atom.mapNumber != null) {
        // Already numbered: this click clears it. If it was the armed
        // pending atom, un-arm too rather than leaving a dangling
        // reference to an atom that's no longer mapped.
        commit((mol) => M.setAtomMapNumber(mol, atomId, null));
        if (pendingMapAtom === atomId) set({ pendingMapAtom: null });
        return;
      }
      if (pendingMapAtom == null) {
        set({ pendingMapAtom: atomId });
        return;
      }
      if (pendingMapAtom === atomId) {
        // Clicked the same atom again: cancel, don't pair it with itself.
        set({ pendingMapAtom: null });
        return;
      }
      const n = M.nextMapNumber(molecule);
      commit((mol) => M.setAtomMapNumber(M.setAtomMapNumber(mol, pendingMapAtom, n), atomId, n));
      set({ pendingMapAtom: null });
    },
    clearAllMapNumbers: () => {
      set({ pendingMapAtom: null });
      commit((mol) => M.clearAllMapNumbers(mol));
    },
    createSchemeFromSelection: () => {
      const { molecule, annotations, selected, selectedAnnotationIds } = get();
      const schemes = buildSchemesFromSelection(molecule, annotations, selected, selectedAnnotationIds);
      if (schemes.length === 0) return 0;
      const before: Snapshot = { molecule, annotations };
      const next: Molecule = { ...molecule, schemes: [...(molecule.schemes ?? []), ...schemes] };
      const first = schemes[0];
      set((s) => ({
        molecule: next,
        selected: new Set(schemeAtomIds(first)),
        selectedAnnotationIds: new Set(schemeArrowIds(first)),
        past: [...s.past, before].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      }));
      return schemes.length;
    },
    buildReaction: (input) => {
      const { molecule, annotations, view, canvasSize, groups } = get();
      const reactants = input.reactants.filter((component) => Object.keys(component.molecule.atoms).length > 0);
      const products = input.products.filter((component) => Object.keys(component.molecule.atoms).length > 0);
      if (reactants.length === 0 || products.length === 0) return null;

      // New work never lands on top of existing work: below it when the
      // canvas has content, centred in the visible viewport when it doesn't
      // (the same placement policy importCompound uses for the empty case).
      const width = reactionRowWidth(reactants, products);
      const box = M.boundingBox(molecule);
      let origin: { left: number; baseline: number };
      if (box) {
        origin = {
          left: (box.minX + box.maxX) / 2 - width / 2,
          baseline: box.maxY + 160,
        };
      } else {
        const viewCenterX = (canvasSize.width / 2 - view.tx) / view.scale;
        const viewCenterY = (canvasSize.height / 2 - view.ty) / view.scale;
        origin = { left: viewCenterX - width / 2, baseline: viewCenterY };
      }

      const result = buildReactionRow(
        molecule,
        annotations,
        { ...input, reactants, products },
        origin
      );
      if (!result) return null;

      const before: Snapshot = { molecule, annotations, groups };
      set((s) => ({
        molecule: result.molecule,
        annotations: result.annotations,
        selected: new Set(result.atomIds),
        selectedAnnotationIds: new Set(result.arrowIds),
        past: [...s.past, before].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      }));
      return result.scheme.id;
    },
    removeScheme: (schemeId) => {
      const { molecule, annotations } = get();
      const schemes = molecule.schemes ?? [];
      if (!schemes.some((scheme) => scheme.id === schemeId)) return;
      const remaining = schemes.filter((scheme) => scheme.id !== schemeId);
      const next: Molecule = { ...molecule };
      if (remaining.length > 0) next.schemes = remaining;
      else delete next.schemes;
      const before: Snapshot = { molecule, annotations };
      set((s) => ({
        molecule: next,
        past: [...s.past, before].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      }));
    },
    selectScheme: (schemeId) => {
      const scheme = (get().molecule.schemes ?? []).find((candidate) => candidate.id === schemeId);
      if (!scheme) return;
      set({
        selected: new Set(schemeAtomIds(scheme)),
        selectedAnnotationIds: new Set(schemeArrowIds(scheme)),
      });
    },
    cleanReaction: (schemeId, options) => {
      const { molecule, annotations } = get();
      // With no explicit scheme and several rows on the page, the command
      // tidies the whole grid: each row is cleaned, then the rows are
      // aligned and stacked. A single scheme keeps the original one-row
      // behaviour (including "clean the scheme containing the selection").
      const allSchemes = molecule.schemes ?? [];
      const result = !schemeId && allSchemes.length > 1
        ? layoutSchemeGrid(molecule, annotations, allSchemes, options)
        : (() => {
            const scheme = findSchemeForAction(schemeId);
            return scheme ? cleanReactionImpl(molecule, annotations, scheme, options) : null;
          })();
      if (!result || result.count === 0) return 0;
      const before: Snapshot = { molecule, annotations };
      set((s) => ({
        molecule: result.molecule,
        annotations: result.annotations,
        past: [...s.past, before].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      }));
      return result.count;
    },
    mapReactionAtoms: (schemeId) => {
      const scheme = findSchemeForAction(schemeId);
      if (!scheme) return 0;
      const { molecule, annotations } = get();
      const interpretation = interpretReaction(molecule, annotations, scheme);
      const steps = interpretation.steps.map((step) => ({
        reactants: step.reactants
          .filter((part): part is Extract<typeof part, { kind: "structure" }> => part.kind === "structure")
          .map((part) => part.atomIds),
        products: step.products
          .filter((part): part is Extract<typeof part, { kind: "structure" }> => part.kind === "structure")
          .map((part) => part.atomIds),
      }));
      const mapping = mapReactionAtomsImpl(molecule, steps);
      if (!mapping) return 0;

      let next = molecule;
      for (const [id, number] of mapping.numbers) {
        const atom = next.atoms[id];
        if (!atom || atom.mapNumber === number) continue;
        next = M.setAtomMapNumber(next, id, number);
      }

      if (next === molecule) {
        set({ reactionMapHighlight: new Set(mapping.mappedAtomIds) });
        return mapping.mappedAtomIds.size;
      }

      const before: Snapshot = { molecule, annotations };
      set((s) => ({
        molecule: next,
        reactionMapHighlight: new Set(mapping.mappedAtomIds),
        past: [...s.past, before].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      }));
      return mapping.mappedAtomIds.size;
    },
    clearReactionMap: (schemeId) => {
      const scheme = findSchemeForAction(schemeId);
      if (!scheme) return;
      const { molecule, annotations } = get();
      const next = clearReactionMapImpl(molecule, schemeAtomIds(scheme));
      if (next === molecule) {
        set({ reactionMapHighlight: new Set() });
        return;
      }
      const before: Snapshot = { molecule, annotations };
      set((s) => ({
        molecule: next,
        reactionMapHighlight: new Set(),
        past: [...s.past, before].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      }));
    },
    validateReactionMap: (schemeId) => {
      const scheme = findSchemeForAction(schemeId);
      return scheme ? validateReactionMapImpl(get().molecule, scheme) : null;
    },
    addCatalyticCycle: (options) => {
      const s = get();
      const nodes = options?.nodes ?? fragmentsForNodes(s.molecule, s.selected);
      if (nodes.length === 0 && !options?.centre) return null;
      const atomIds = nodes.flat();
      const centre = options?.centre ?? centroidOf(s.molecule, atomIds, { x: 0, y: 0 });
      const radius = options?.radius ?? suggestedCycleRadius(s.molecule, centre, nodes);
      const cycle: CatalyticCycle = {
        id: `cycle-${nextId()}`,
        centre,
        radius,
        clockwise: options?.clockwise ?? true,
        nodes,
      };
      commit((mol) => ({ ...mol, cycles: [...(mol.cycles ?? []), cycle] }));
      set({ selectedCycleId: cycle.id });
      return cycle.id;
    },
    removeCatalyticCycle: (cycleId) => {
      commit((mol) => {
        const cycles = mol.cycles ?? [];
        if (!cycles.some((cycle) => cycle.id === cycleId)) return mol;
        const remaining = cycles.filter((cycle) => cycle.id !== cycleId);
        const next: Molecule = { ...mol };
        if (remaining.length > 0) next.cycles = remaining;
        else delete next.cycles;
        return next;
      });
      if (get().selectedCycleId === cycleId) set({ selectedCycleId: null });
    },
    selectCatalyticCycle: (cycleId) =>
      set((s) => {
        if (!cycleId) return { selectedCycleId: null };
        const expanded = expandGroupSelection(s.groups, [], [], [cycleId]);
        return {
          selectedCycleId: cycleId,
          selected: expanded.atomIds.size > 0 ? expanded.atomIds : s.selected,
          selectedAnnotationIds: expanded.annotationIds.size > 0 ? expanded.annotationIds : s.selectedAnnotationIds,
        };
      }),
    addCycleNode: (cycleId, atomIds) => {
      const s = get();
      const cycle = (s.molecule.cycles ?? []).find((candidate) => candidate.id === cycleId);
      if (!cycle) return false;
      const source = atomIds ? [...atomIds] : [...s.selected];
      // A structure already on the ring (or one that shares an atom with a
      // node) cannot be a second intermediate: adding it again would draw
      // two overlapping arcs and leave a duplicate that delete/undo cannot
      // tell apart. Treat the repeat as a no-op instead.
      const existing = new Set(cycle.nodes.flat());
      const nodes = fragmentsForNodes(s.molecule, source).filter(
        (node) => !node.some((id) => existing.has(id))
      );
      if (nodes.length === 0) return false;
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) =>
          candidate.id === cycleId ? { ...candidate, nodes: [...candidate.nodes, ...nodes] } : candidate
        ),
      }));
      return true;
    },
    removeCycleNode: (cycleId, nodeIndex) => {
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) =>
          candidate.id === cycleId
            ? { ...candidate, nodes: candidate.nodes.filter((_, index) => index !== nodeIndex) }
            : candidate
        ),
      }));
    },
    setCycleDirection: (cycleId, clockwise) => {
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) =>
          candidate.id === cycleId
            ? { ...candidate, clockwise: clockwise ?? !candidate.clockwise }
            : candidate
        ),
      }));
    },
    setCycleScale: (cycleId, scale) => {
      const clamped = Math.max(0.4, Math.min(3, Number.isFinite(scale) ? scale : 1));
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) =>
          candidate.id === cycleId ? { ...candidate, scale: clamped } : candidate
        ),
      }));
    },
    setCycleRadius: (cycleId, radius) => {
      const clamped = Math.max(20, Math.min(1_000_000, Number.isFinite(radius) ? radius : 100));
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) =>
          candidate.id === cycleId ? { ...candidate, radius: clamped } : candidate
        ),
      }));
    },
    addCycleSide: (cycleId, direction, angle, label) => {
      const cycle = findCycleForAction(cycleId);
      if (!cycle) return null;
      const side: CycleSide = {
        id: `side-${nextId()}`,
        direction,
        angle: angle ?? -Math.PI / 4 + ((cycle.sides?.length ?? 0) * Math.PI) / 2,
        ...(label ? { label } : {}),
      };
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) =>
          candidate.id === cycleId ? { ...candidate, sides: [...(candidate.sides ?? []), side] } : candidate
        ),
      }));
      return side.id;
    },
    removeCycleSide: (cycleId, sideId) => {
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) => {
          if (candidate.id !== cycleId) return candidate;
          const sides = (candidate.sides ?? []).filter((side) => side.id !== sideId);
          const next: CatalyticCycle = { ...candidate };
          if (sides.length > 0) next.sides = sides;
          else delete next.sides;
          return next;
        }),
      }));
    },
    attachCycleLabel: (cycleId, label) => {
      const trimmed = label.trim().slice(0, 120);
      commit((mol) => ({
        ...mol,
        cycles: (mol.cycles ?? []).map((candidate) => {
          if (candidate.id !== cycleId) return candidate;
          const next: CatalyticCycle = { ...candidate };
          if (trimmed) next.label = trimmed;
          else delete next.label;
          return next;
        }),
      }));
    },
    moveCatalyticCycle: (cycleId, dx, dy) => {
      const cycle = findCycleForAction(cycleId);
      if (!cycle) return;
      const moves: Record<string, Point> = {};
      for (const id of cycleAtomIds(cycle)) {
        const atom = get().molecule.atoms[id];
        if (atom) moves[id] = { x: atom.x + dx, y: atom.y + dy };
      }
      commit((mol) => {
        const moved = M.moveAtoms(mol, moves);
        return {
          ...moved,
          cycles: (moved.cycles ?? []).map((candidate) =>
            candidate.id === cycleId
              ? { ...candidate, centre: { x: candidate.centre.x + dx, y: candidate.centre.y + dy } }
              : candidate
          ),
        };
      });
    },
    setRotationSession: (s) => set({ rotationSession: s }),
    resetRotation: () => {
      const { selected, rotationSession } = get();
      if (!rotationSession) return;
      const key = [...selected].sort().join(",");
      if (rotationSession.key !== key) return;
      commit((mol) => {
        const atoms = { ...mol.atoms };
        for (const id of selected) {
          const orig = rotationSession.original[id];
          if (orig && atoms[id]) atoms[id] = { ...atoms[id], x: orig.x, y: orig.y };
        }
        return { ...mol, atoms };
      });
    },
    setContextMenu: (m) => set({ contextMenu: m }),
    setAtomHighlightColor: (id, color) => commit((mol) => M.setAtomHighlight(mol, id, color)),
    setAtomAcidBasePKa: (id, pKa) => commit((mol) => M.setAtomAcidBasePKa(mol, id, pKa)),
    toggleAtomIgnoreValence: (id) => commit((mol) => {
      const a = mol.atoms[id];
      if (!a) return mol;
      return M.setAtomIgnoreValence(mol, id, !a.ignoreValence);
    }),
    setBondHighlightColor: (id, color) => commit((mol) => M.setBondHighlight(mol, id, color)),
    duplicateSelection: () => {
      const { molecule, selected, annotations } = get();
      if (selected.size === 0) return;
      const fragment = M.subMolecule(molecule, selected);
      if (Object.keys(fragment.atoms).length === 0) return;
      const before: Snapshot = { molecule, annotations };
      const { mol: merged, newAtomIds } = M.insertMolecule(molecule, fragment, 24, 24);
      set({
        molecule: merged,
        past: [...get().past, before].slice(-HISTORY_LIMIT),
        future: [],
        selected: new Set(newAtomIds),
      });
    },
    toggleShowHydrogens: () => set((s) => ({ showHydrogens: !s.showHydrogens })),
    toggleAromaticityOverlay: () => set((s) => ({ showAromaticityOverlay: !s.showAromaticityOverlay })),
    toggleFreeAngle: () => set((s) => ({ freeAngle: !s.freeAngle })),
    toggleExplicitHydrogens: () => {
      const { molecule } = get();
      if (M.hasExplicitHydrogens(molecule)) {
        commit((mol) => M.stripExplicitHydrogens(mol));
      } else {
        commit((mol) => addExplicitHydrogens(mol));
      }
    },
    toggleMonochromeAtoms: () => set((s) => ({ monochromeAtoms: !s.monochromeAtoms })),
    toggle3DView: () => set((s) => ({ show3DView: !s.show3DView })),
    collapseSelectionToGroups: () => {
      const { molecule, selected, annotations } = get();
      const ids = [...selected];
      if (ids.length === 0) return 0;
      const matches = findCollapsibleGroups(molecule, { candidateIds: ids });
      if (matches.length === 0) return 0;
      const before: Snapshot = { molecule, annotations };
      // Largest match per component first, so a Boc isn't partially eaten by
      // an OMe matched inside it on an earlier pass.
      let next = molecule;
      for (const match of matches) next = collapseToGroup(next, match);
      set({ molecule: next, selected: new Set<string>(), linkedAtomId: null, past: [...get().past, before], future: [] });
      return matches.length;
    },
    defineRGroupFromSelection: (label) => {
      const { molecule, selected } = get();
      const ids = [...selected].filter((id) => !!molecule.atoms[id]);
      if (ids.length === 0) {
        set({ status: "status.rgroupEmptySelection" });
        return;
      }
      const next = defineRGroupImpl(molecule, label, ids);
      if (next === molecule) {
        // The only refusal left at this point is a non-R-shaped label (the
        // empty-selection case is handled above).
        set({ status: "status.rgroupLabelInvalid" });
        return;
      }
      // One undo step for the whole user intent (extraction + registration);
      // `next` was computed from this same synchronous state, so handing it
      // to commit directly keeps commit's object-group pruning in the loop.
      commit(() => next);
      // The selection's atoms now live inside the definition — nothing on
      // the canvas left to keep selected.
      set({
        selected: new Set<string>(),
        status: translate(get().language, "status.rgroupDefined", { label }),
      });
      get().announce("a11y.rgroupDefined", { label });
    },
    clearRGroups: () => {
      const { molecule } = get();
      if (!molecule.rgroups || Object.keys(molecule.rgroups).length === 0) {
        set({ status: "status.rgroupNothingDefined" });
        return;
      }
      commit((mol) => clearRGroupsImpl(mol));
      set({ status: "status.rgroupCleared" });
      get().announce("a11y.rgroupCleared");
    },
    addReagentRow: (partial = {}) => {
      if (get().embedReadOnly) return "";
      const row = newReagentRow(partial);
      commit((mol) => ({
        ...mol,
        reagentTable: {
          ...(mol.reagentTable ?? { rows: [] }),
          rows: [...(mol.reagentTable?.rows ?? []), row],
        },
      }));
      return row.id;
    },
    updateReagentRow: (id, patch) => {
      const table = get().molecule.reagentTable;
      if (!table?.rows.some((row) => row.id === id)) return;
      commit((mol) => {
        const current = mol.reagentTable;
        if (!current) return mol;
        return {
          ...mol,
          reagentTable: {
            ...current,
            rows: current.rows.map((row) => (row.id === id ? { ...row, ...patch, id: row.id } : row)),
          },
        };
      });
    },
    removeReagentRow: (id) => {
      const table = get().molecule.reagentTable;
      if (!table?.rows.some((row) => row.id === id)) return;
      commit((mol) => {
        const current = mol.reagentTable;
        if (!current) return mol;
        const rows = current.rows.filter((row) => row.id !== id);
        if (rows.length === 0) {
          const { reagentTable: _removed, ...rest } = mol;
          return rest;
        }
        return { ...mol, reagentTable: { ...current, rows } };
      });
    },
    clearReagentTable: () => {
      if (!get().molecule.reagentTable) return;
      commit((mol) => {
        const { reagentTable: _removed, ...rest } = mol;
        return rest;
      });
    },
    setReagentTable: (table) => {
      commit((mol) => {
        if (!table || table.rows.length === 0) {
          const { reagentTable: _removed, ...rest } = mol;
          return rest;
        }
        return { ...mol, reagentTable: table };
      });
    },
    setReagentScale: (mmol) => {
      commit((mol) => {
        const current = mol.reagentTable ?? { rows: [] };
        if (mmol === undefined || !Number.isFinite(mmol) || mmol <= 0) {
          const { scaleMmol: _removed, ...rest } = current;
          return { ...mol, reagentTable: rest };
        }
        return { ...mol, reagentTable: { ...current, scaleMmol: mmol } };
      });
    },
    addReagentRowsFromSelection: (role = "reactant") => {
      const { selected, molecule } = get();
      if (selected.size === 0) return 0;
      const rows = reagentRowsFromAtoms(molecule, selected, role);
      if (rows.length === 0) return 0;
      commit((mol) => ({
        ...mol,
        reagentTable: {
          ...(mol.reagentTable ?? { rows: [] }),
          rows: [...(mol.reagentTable?.rows ?? []), ...rows],
        },
      }));
      return rows.length;
    },
    expandGenericStructure: () => {
      const { molecule } = get();
      const result = expandGenericImpl(molecule);
      if (result.count === 0) {
        set({
          status:
            Object.keys(molecule.rgroups ?? {}).length > 0
              ? "status.rgroupNoLabels"
              : "status.rgroupNothingDefined",
        });
        return;
      }
      commit(() => result.mol);
      set({ status: translate(get().language, "status.rgroupExpanded", { count: result.count }) });
      get().announce("a11y.rgroupExpanded", { count: result.count });
    },
    setProjectFileName: (name) => set({ projectFileName: name }),
    setLinkedAtomId: (id) => set({ linkedAtomId: id }),
    clear3DAtomLink: () => {
      const linked = get().linkedAtomId;
      if (linked === null) return;
      set({ linkedAtomId: null });
      // The link tool's click replaced the whole selection with just this
      // atom (setSelected(new Set([atomId]))), so a selection that now
      // contains exactly it is the link's own work — drop it. Anything
      // larger means the user has been selecting on the canvas since.
      if (get().selected.size === 1 && get().selected.has(linked)) get().clearSelection();
    },
    setSnapAngleDegrees: (deg) => {
      set({ snapAngleDegrees: deg });
      try {
        localStorage.setItem(SNAP_ANGLE_STORAGE_KEY, String(deg));
      } catch {
        // localStorage unavailable — preference just won't survive a reload.
      }
    },
    setEmbed3DMethod: (method) => set({ embed3DMethod: method }),
    setStructure3DStyle: (style) => {
      set({ structure3DStyle: style });
      try {
        localStorage.setItem(STRUCTURE3D_STYLE_STORAGE_KEY, style);
      } catch {
        // localStorage unavailable — preference just won't survive a reload.
      }
    },
    setStructure3DColorScheme: (scheme) => {
      set({ structure3DColorScheme: scheme });
      try {
        localStorage.setItem(STRUCTURE3D_COLOR_STORAGE_KEY, scheme);
      } catch {
        // localStorage unavailable — preference just won't survive a reload.
      }
    },
    setStructure3DSurface: (surface) => {
      set({ structure3DSurface: surface });
      try {
        localStorage.setItem(STRUCTURE3D_SURFACE_STORAGE_KEY, surface);
      } catch {
        // localStorage unavailable — preference just won't survive a reload.
      }
    },
    setStructure3DSurfaceOpacity: (opacity) => {
      const clamped = clampSurfaceOpacity(opacity);
      set({ structure3DSurfaceOpacity: clamped });
      try {
        localStorage.setItem(STRUCTURE3D_SURFACE_OPACITY_STORAGE_KEY, String(clamped));
      } catch {
        // localStorage unavailable — preference just won't survive a reload.
      }
    },
    toggleComputedStereo: () =>
      set((s) => {
        const showComputedStereo = !s.showComputedStereo;
        try {
          localStorage.setItem(COMPUTED_STEREO_STORAGE_KEY, String(showComputedStereo));
        } catch {
          // localStorage unavailable — preference just won't survive a reload.
        }
        return { showComputedStereo };
      }),
    toggleReactionInterpretation: () =>
      set((s) => ({ showReactionInterpretation: !s.showReactionInterpretation })),
    setCanvasSize: (size) => set({ canvasSize: size }),
    // Annotations are part of "everything" — a reaction scheme is mostly
    // arrows and condition text, so selecting only the atoms and leaving
    // the annotations behind made Ctrl+A useless for exactly the drawings
    // it most looked like it was for: a following copy/paste, rotate, or
    // Delete took the molecule and silently dropped the scheme around it.
    // (The Delete shortcut already covers both sets — see
    // useKeyboardShortcuts — so this doesn't strand anything half-selected.)
    selectAll: () =>
      set((s) => ({
        selected: new Set(Object.keys(s.molecule.atoms)),
        selectedAnnotationIds: new Set(Object.keys(s.annotations)),
      })),
    // Escape's "deselect everything": the ring figure selection lives in its
    // own field, so it has to be cleared here too or a cycle would stay
    // selected (and stay the next Delete's target) after Escape.
    clearSelection: () => set({ selected: new Set(), selectedCycleId: null }),

    setSelectedAnnotationIds: (ids) =>
      set((s) => {
        if (ids.size === 0) return { selectedAnnotationIds: ids };
        const expanded = expandGroupSelection(s.groups, [], ids, []);
        return {
          selectedAnnotationIds: expanded.annotationIds,
          selected: expanded.atomIds.size > 0 ? expanded.atomIds : s.selected,
          selectedCycleId: expanded.cycleIds.size === 1 ? [...expanded.cycleIds][0] : s.selectedCycleId,
        };
      }),
    setAlignmentGuides: (guides) =>
      set((s) =>
        guides.length === 0 && s.alignmentGuides.length === 0 ? s : { alignmentGuides: guides },
      ),
    setEditingTextId: (id) => set({ editingTextId: id }),
    setArrowVariant: (v) => set({ arrowVariant: v }),
    setArrowArc: (arc) =>
      set((s) => ({ arrowArc: arc, arrowVariant: isCurvedVariant(s.arrowVariant) ? s.arrowVariant : "curved" })),
    setArrowBarb: (b) => set({ arrowBarb: b }),
    setArrowHeadSize: (s) => set({ arrowHeadSize: s }),
    setArrowDashed: (d) => set({ arrowDashed: d }),
    setArrowHeadStyle: (s) => set({ arrowHeadStyle: s }),
    setArrowTailStyle: (s) => set({ arrowTailStyle: s }),
    setArrowShaftStyle: (s) => set({ arrowShaftStyle: s }),
    setArrowPreview: (p) => set({ arrowPreview: p }),
    setCyclePreview: (p) => set({ cyclePreview: p }),
    setBracketPairPreview: (p) => set({ bracketPairPreview: p }),
    setShapePreview: (p) => set({ shapePreview: p }),
    setOrbitalPreview: (p) => set({ orbitalPreview: p }),
    setTlcPreview: (p) => set({ tlcPreview: p }),
    setBracketVariant: (v) => set({ bracketVariant: v }),
    setBracketFacing: (f) => set({ bracketFacing: f }),
    setShapeVariant: (v) => set({ shapeVariant: v }),
    setShapeFilled: (f) => set({ shapeFilled: f }),
    setOrbitalVariant: (v) => set({ orbitalVariant: v }),
    setOrbitalFilled: (f) => set({ orbitalFilled: f }),

    addAtom: (p, element, group, isotope) => {
      const id = nextId();
      commit((mol) => M.addAtom(mol, id, p, element, group, isotope));
      return id;
    },

    addAtomWithBond: (p, element, fromAtomId, group, isotope, bond) => {
      const id = nextId();
      commit((mol) => {
        let next = M.addAtom(mol, id, p, element, group, isotope);
        if (fromAtomId && mol.atoms[fromAtomId]) {
          next = M.addBond(next, nextId(), fromAtomId, id, bond?.order ?? 1, bond?.stereo ?? "none", bond?.dative ?? false);
        }
        // Anchor first: clean2d seeds each component's BFS at the first id,
        // so the anchor (not the new atom) is what gets held in place when
        // the anchor has no other bonds to pin it as a boundary atom.
        return polishDrawn(next, fromAtomId && mol.atoms[fromAtomId] ? [fromAtomId, id] : [id]);
      });
      return id;
    },

    addReactiveSiteAtom: (p, presetId) => {
      const preset = REACTIVE_SITE_PRESETS.find((pr) => pr.id === presetId);
      if (!preset) return null;
      const id = nextId();
      commit((mol) => {
        let next = M.addAtom(mol, id, p, "C", preset.label);
        next = M.setAtomChargeAbsolute(next, id, preset.charge);
        next = M.setAtomLonePairs(next, id, preset.lonePairs);
        return next;
      });
      return id;
    },

    addReactiveSiteAtomWithBond: (p, presetId, fromAtomId) => {
      const preset = REACTIVE_SITE_PRESETS.find((pr) => pr.id === presetId);
      if (!preset) return null;
      const id = nextId();
      commit((mol) => {
        let next = M.addAtom(mol, id, p, "C", preset.label);
        next = M.setAtomChargeAbsolute(next, id, preset.charge);
        next = M.setAtomLonePairs(next, id, preset.lonePairs);
        if (fromAtomId && mol.atoms[fromAtomId]) {
          next = M.addBond(next, nextId(), fromAtomId, id, 1, "none");
        }
        // Anchor-first polish set — see addAtomWithBond.
        return polishDrawn(next, fromAtomId && mol.atoms[fromAtomId] ? [fromAtomId, id] : [id]);
      });
      return id;
    },

    addBond: (a1, a2, order = 1, stereo = "none", dative = false) => {
      commit((mol) => M.addBond(mol, nextId(), a1, a2, order, stereo, dative));
    },

    applyFlatCoordinates: (moves) => commit((mol) => M.moveAtoms(mol, moves)),

    addChain: (fromAtomId, anchor, points) => {
      if (fromAtomId === null && points.length === 0) {
        // Plain click on empty canvas: just the one new carbon, same as
        // the atom tool — no bonds, nothing else to grow yet.
        get().addAtom(anchor, "C");
        return;
      }
      if (fromAtomId !== null && points.length === 0) return; // click on an existing atom with no drag: no-op
      const drawnIds: string[] = [];
      commit((mol) => {
        let next = mol;
        let prevId = fromAtomId;
        if (prevId === null) {
          prevId = nextId();
          drawnIds.push(prevId);
          next = M.addAtom(next, prevId, anchor, "C");
        }
        for (const p of points) {
          const atomId = nextId();
          drawnIds.push(atomId);
          next = M.addAtom(next, atomId, p, "C");
          next = M.addBond(next, nextId(), prevId, atomId, 1, "none");
          prevId = atomId;
        }
        // Include the existing anchor (anchor-first) so the chain's first
        // atom idealizes its attachment angle too — see addAtomWithBond.
        return polishDrawn(
          next,
          fromAtomId !== null && mol.atoms[fromAtomId] ? [fromAtomId, ...drawnIds] : drawnIds
        );
      });
    },

    setAtomElementOf: (id, element) => commit((mol) => M.setAtomElement(mol, id, element)),
    setAtomGroupOf: (id, group) => commit((mol) => M.setAtomGroup(mol, id, group)),
    setAtomReactiveSiteOf: (id, presetId) => {
      const preset = REACTIVE_SITE_PRESETS.find((pr) => pr.id === presetId);
      if (!preset) return;
      commit((mol) => M.setAtomReactiveSite(mol, id, preset.label, preset.charge, preset.lonePairs));
    },
    setAtomLabelOf: (id, raw) => {
      const parsed = parseAtomLabel(raw);
      if (parsed.kind === "invalid") {
        set({ status: "status.invalidLabel" });
        return;
      }
      commit((mol) => {
        let next = mol;
        switch (parsed.kind) {
          case "element":
            next = M.setAtomElement(next, id, parsed.element);
            break;
          case "isotope":
            next = M.setAtomIsotope(next, id, parsed.element, parsed.massNumber);
            break;
          case "presetGroup":
            next = M.setAtomGroup(next, id, parsed.groupId);
            break;
          case "formula":
            next = M.setAtomCustomGroup(next, id, parsed.formula, parsed.formula);
            break;
          case "generic":
            next = M.setAtomCustomGroup(next, id, parsed.text, undefined);
            break;
        }
        return M.setAtomChargeAbsolute(next, id, parsed.charge);
      });
    },
    setAtomIsotopeOf: (id, presetId) => {
      const preset = ISOTOPE_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      commit((mol) => M.setAtomIsotope(mol, id, preset.element, preset.massNumber));
    },
    clearAtomIsotopeOf: (id) => commit((mol) => M.clearAtomIsotope(mol, id)),
    cycleAtomStereoLabel: (id) => commit((mol) => M.cycleAtomStereoLabel(mol, id)),
    setAtomCharge: (id, delta) => commit((mol) => M.setAtomCharge(mol, id, delta)),
    setAtomChargeOffset: (id, dx, dy) => commit((mol) => M.setAtomChargeOffset(mol, id, dx, dy)),
    setLonePairOffset: (id, index, x, y) => commit((mol) => M.setLonePairOffset(mol, id, index, x, y)),
    clearLonePairOffset: (id, index) => commit((mol) => M.clearLonePairOffset(mol, id, index)),
    setAtomRadicalOffset: (id, dx, dy) => commit((mol) => M.setAtomRadicalOffset(mol, id, dx, dy)),
    setAtomStereoLabelOffset: (id, dx, dy) => commit((mol) => M.setAtomStereoLabelOffset(mol, id, dx, dy)),
    setAtomMapNumberOffset: (id, dx, dy) => commit((mol) => M.setAtomMapNumberOffset(mol, id, dx, dy)),
    cycleAtomLonePairs: (id) => commit((mol) => M.cycleAtomLonePairs(mol, id)),
    toggleAtomRadical: (id) => commit((mol) => M.toggleAtomRadical(mol, id)),
    setBondOrder: (id, order) => commit((mol) => M.setBondOrder(mol, id, order)),
    setBondStereo: (id, stereo) => commit((mol) => M.setBondStereo(mol, id, stereo)),
    setBondDative: (id, dative) => commit((mol) => M.setBondDative(mol, id, dative)),
    highlightSelection: (color) => {
      const { selected } = get();
      commit((mol) => M.setHighlightForSelection(mol, selected, color));
    },
    toggleIgnoreValenceForSelection: () => {
      const { molecule, selected } = get();
      if (selected.size === 0) return;
      const first = [...selected][0];
      const target = !molecule.atoms[first]?.ignoreValence;
      commit((mol) => {
        let next = mol;
        for (const id of selected) next = M.setAtomIgnoreValence(next, id, target);
        return next;
      });
    },
    flipBondDirection: (id) => commit((mol) => M.flipBondDirection(mol, id)),
    cycleDoubleBondSide: (id) => commit((mol) => M.cycleDoubleBondSide(mol, id)),
    deleteAtom: (id) => commit((mol) => M.deleteAtom(mol, id)),
    deleteBond: (id) => commit((mol) => M.deleteBond(mol, id)),
    deleteAtomTransient: (id) => {
      set((s) => ({ molecule: M.deleteAtom(s.molecule, id), hasUnsavedChanges: true }));
    },
    deleteBondTransient: (id) => {
      set((s) => ({ molecule: M.deleteBond(s.molecule, id), hasUnsavedChanges: true }));
    },

    deleteSelection: () => {
      const { selected, selectedCycleId } = get();
      if (selected.size === 0) {
        // Nothing structural is selected, so Delete targets the cycle figure
        // itself — leaving its intermediates on the canvas, the same result
        // as Delete on a selected annotation.
        if (selectedCycleId) {
          get().removeCatalyticCycle(selectedCycleId);
          set({ selectedCycleId: null });
        }
        return;
      }
      commit((mol) => {
        let next = mol;
        selected.forEach((id) => { next = M.deleteAtom(next, id); });
        return next;
      });
      set({ selected: new Set() });
    },

    placeRing: (template, center, attachment) => {
      commit((mol) => placeRingImpl(mol, template, center, attachment));
    },
    placeFunctionalGroup: (template, center, attachment) => {
      commit((mol) => placeFunctionalGroupImpl(mol, template, center, attachment, get().functionalGroupDesiredAngle));
    },

    loadMolecule: (mol) => set({ molecule: mol, past: [], future: [], selected: new Set(), hasUnsavedChanges: true }),
    loadProject: (data) => {
      // Documents are installed verbatim, so their ids come from whichever
      // session last saved them - while nextId() restarts at 1 for this page.
      // Without this, the first atom drawn after a restore overwrote an
      // existing atom and left its bonds pointing at the replacement.
      reserveIds(idsUsedByDocuments(data.tabs));
      const active = data.tabs.find((tb) => tb.id === data.activeTabId) ?? data.tabs[0];
      const tabDocuments: Record<string, TabDocument> = {};
      for (const tb of data.tabs) {
        if (tb.id === active.id) continue; // lives in the top-level fields below instead
        tabDocuments[tb.id] = {
          molecule: tb.molecule,
          annotations: tb.annotations,
          groups: tb.groups ?? [],
          view: tb.view,
          page: tb.page ?? defaultPageSetup(),
          past: [],
          future: [],
          hasUnsavedChanges: false,
        };
      }
      set({
        tabs: data.tabs.map((tb) => ({ id: tb.id, title: tb.title })),
        activeTabId: active.id,
        tabDocuments,
        molecule: active.molecule,
        annotations: active.annotations,
        groups: active.groups ?? [],
        view: active.view,
        page: active.page ?? defaultPageSetup(),
        past: [],
        future: [],
        // Just opened exactly what's on disk — nothing to save yet, in this
        // tab or any other.
        hasUnsavedChanges: false,
        ...transientResetFields(),
      });
    },
    importMoleculeAsNewTab: (mol, title, annotations = {}, page = defaultPageSetup()) => {
      tabNumberCounter += 1;
      const id = `tab-${nextId()}`;
      const tabTitle = title ?? translate(get().language, "tab.defaultTitle", { n: tabNumberCounter });
      set((s) => ({
        tabs: [...s.tabs, { id, title: tabTitle }],
        tabDocuments: {
          ...s.tabDocuments,
          [s.activeTabId]: snapshotActiveDocument(s),
        },
        activeTabId: id,
        molecule: mol,
        annotations,
        groups: [],
        view: DEFAULT_VIEW,
        page,
        past: [],
        future: [],
        hasUnsavedChanges: true,
        ...transientResetFields(),
      }));
    },
    importProjectAsNewTabs: (data) => {
      reserveIds(idsUsedByDocuments(data.tabs));
      const activeSaved = data.tabs.find((tb) => tb.id === data.activeTabId) ?? data.tabs[0];
      const idMap = new Map<string, string>();
      const newTabInfos: TabInfo[] = [];
      const newTabDocuments: Record<string, TabDocument> = {};
      for (const tb of data.tabs) {
        const newId = `tab-${nextId()}`;
        idMap.set(tb.id, newId);
        newTabInfos.push({ id: newId, title: tb.title });
        if (tb.id === activeSaved.id) continue; // lives in the top-level fields below instead
        newTabDocuments[newId] = {
          molecule: tb.molecule,
          annotations: tb.annotations,
          groups: tb.groups ?? [],
          view: tb.view,
          page: tb.page ?? defaultPageSetup(),
          past: [],
          future: [],
          hasUnsavedChanges: true,
        };
      }
      const newActiveId = idMap.get(activeSaved.id)!;
      set((s) => ({
        tabs: [...s.tabs, ...newTabInfos],
        tabDocuments: { ...s.tabDocuments, [s.activeTabId]: snapshotActiveDocument(s), ...newTabDocuments },
        activeTabId: newActiveId,
        molecule: activeSaved.molecule,
        annotations: activeSaved.annotations,
        groups: activeSaved.groups ?? [],
        view: activeSaved.view,
        page: activeSaved.page ?? defaultPageSetup(),
        past: [],
        future: [],
        hasUnsavedChanges: true,
        ...transientResetFields(),
      }));
    },
    getAllTabsForSave: () => {
      const s = get();
      return s.tabs.map((tb) => {
        if (tb.id === s.activeTabId) {
          return { id: tb.id, title: tb.title, molecule: s.molecule, annotations: s.annotations, groups: s.groups, view: s.view, page: s.page };
        }
        const doc = s.tabDocuments[tb.id];
        return {
          id: tb.id,
          title: tb.title,
          molecule: doc?.molecule ?? M.emptyMolecule(),
          annotations: doc?.annotations ?? {},
          groups: doc?.groups ?? [],
          view: doc?.view ?? DEFAULT_VIEW,
          page: doc?.page ?? defaultPageSetup(),
        };
      });
    },
    addTab: () => {
      tabNumberCounter += 1;
      const id = `tab-${nextId()}`;
      const title = translate(get().language, "tab.defaultTitle", { n: tabNumberCounter });
      set((s) => ({
        tabs: [...s.tabs, { id, title }],
        tabDocuments: {
          ...s.tabDocuments,
          [s.activeTabId]: snapshotActiveDocument(s),
          [id]: { molecule: M.emptyMolecule(), annotations: {}, groups: [], view: DEFAULT_VIEW, page: defaultPageSetup(), past: [], future: [], hasUnsavedChanges: false },
        },
        activeTabId: id,
        molecule: M.emptyMolecule(),
        annotations: {},
        groups: [],
        view: DEFAULT_VIEW,
        page: defaultPageSetup(),
        past: [],
        future: [],
        hasUnsavedChanges: false,
        ...transientResetFields(),
      }));
    },
    switchToTab: (id) => {
      const s = get();
      if (id === s.activeTabId || !s.tabs.some((tb) => tb.id === id)) return;
      const incoming = s.tabDocuments[id];
      if (!incoming) return;
      set((s2) => ({
        tabDocuments: { ...s2.tabDocuments, [s2.activeTabId]: snapshotActiveDocument(s2) },
        activeTabId: id,
        molecule: incoming.molecule,
        annotations: incoming.annotations,
        groups: incoming.groups,
        view: incoming.view,
        page: incoming.page,
        past: incoming.past,
        future: incoming.future,
        hasUnsavedChanges: incoming.hasUnsavedChanges,
        ...transientResetFields(),
      }));
    },
    closeTab: (id) => {
      const s = get();
      if (s.tabs.length <= 1) return; // there must always be at least one tab
      const idx = s.tabs.findIndex((tb) => tb.id === id);
      if (idx === -1) return;

      if (id !== s.activeTabId) {
        // Closing a tab that isn't the active one doesn't touch the
        // top-level fields at all — just drop its stored data.
        set((s2) => {
          const tabDocuments = { ...s2.tabDocuments };
          delete tabDocuments[id];
          return { tabs: s2.tabs.filter((tb) => tb.id !== id), tabDocuments };
        });
        return;
      }

      // Closing the active tab: step to its neighbor (preferring the one
      // before it, so closing rightmost tabs steps left — the direction
      // most browsers/editors use) before dropping it, the same way
      // switchToTab would, since there's no "no tab active" state.
      const neighborId = s.tabs[idx > 0 ? idx - 1 : idx + 1].id;
      const incoming = s.tabDocuments[neighborId];
      if (!incoming) return;
      set((s2) => {
        const tabDocuments = { ...s2.tabDocuments };
        delete tabDocuments[id];
        return {
          tabs: s2.tabs.filter((tb) => tb.id !== id),
          tabDocuments,
          activeTabId: neighborId,
          molecule: incoming.molecule,
          annotations: incoming.annotations,
          groups: incoming.groups,
          view: incoming.view,
          page: incoming.page,
          past: incoming.past,
          future: incoming.future,
          hasUnsavedChanges: incoming.hasUnsavedChanges,
          ...transientResetFields(),
        };
      });
    },
    renameTab: (id, title) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      set((s) => ({ tabs: s.tabs.map((tb) => (tb.id === id ? { ...tb, title: trimmed } : tb)) }));
    },
    markProjectSaved: () =>
      set((s) => ({
        hasUnsavedChanges: false,
        tabDocuments: Object.fromEntries(Object.entries(s.tabDocuments).map(([id, doc]) => [id, { ...doc, hasUnsavedChanges: false }])),
      })),

    importCompound: (mol) => {
      if (Object.keys(mol.atoms).length === 0) return;
      const { molecule, view, canvasSize } = get();
      const baseBox = M.boundingBox(molecule);
      const incomingBox = M.boundingBox(mol);
      let dx = 0;
      let dy = 0;
      if (incomingBox) {
        if (baseBox) {
          // Drop the new compound just to the right of whatever's already drawn.
          const margin = 60;
          dx = baseBox.maxX + margin - incomingBox.minX;
          dy = (baseBox.minY + baseBox.maxY) / 2 - (incomingBox.minY + incomingBox.maxY) / 2;
        } else {
          // Canvas is empty: center the new compound on whatever's actually
          // visible right now, not the world origin — the origin sits at the
          // canvas's top-left corner (view starts at tx=0, ty=0), not its
          // middle, so centering there could drop the molecule half off-screen.
          const viewCenterX = (canvasSize.width / 2 - view.tx) / view.scale;
          const viewCenterY = (canvasSize.height / 2 - view.ty) / view.scale;
          dx = viewCenterX - (incomingBox.minX + incomingBox.maxX) / 2;
          dy = viewCenterY - (incomingBox.minY + incomingBox.maxY) / 2;
        }
      }
      const before: Snapshot = { molecule, annotations: get().annotations };
      const { mol: merged, newAtomIds } = M.insertMolecule(molecule, mol, dx, dy);
      set({
        molecule: merged,
        past: [...get().past, before].slice(-HISTORY_LIMIT),
        future: [],
        selected: new Set(newAtomIds),
      });
    },

    clear: () =>
      set({
        molecule: M.emptyMolecule(),
        annotations: {},
        past: [],
        future: [],
        selected: new Set(),
        selectedAnnotationIds: new Set(),
        editingTextId: null,
        hasUnsavedChanges: false,
      }),

    resetView: () => {
      const { molecule, annotations, canvasSize } = get();
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const a of Object.values(molecule.atoms)) {
        minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x);
        minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
      }
      for (const ann of Object.values(annotations)) {
        if (ann.kind === "arrow") {
          minX = Math.min(minX, ann.x1, ann.x2); maxX = Math.max(maxX, ann.x1, ann.x2);
          minY = Math.min(minY, ann.y1, ann.y2); maxY = Math.max(maxY, ann.y1, ann.y2);
        } else if (ann.kind === "orbital") {
          // The one annotation anchored at a center instead of a corner: its
          // extent is the nucleus ± the lobe length (roundly generous for
          // the lobes' width, which is fine for a fit-to-content box).
          minX = Math.min(minX, ann.x - ann.size); maxX = Math.max(maxX, ann.x + ann.size);
          minY = Math.min(minY, ann.y - ann.size); maxY = Math.max(maxY, ann.y + ann.size);
        } else {
          minX = Math.min(minX, ann.x); maxX = Math.max(maxX, ann.x + ann.width);
          minY = Math.min(minY, ann.y); maxY = Math.max(maxY, ann.y + ann.height);
        }
      }
      if (minX === Infinity) {
        // Nothing drawn — back to exactly where the app opens.
        set({ view: DEFAULT_VIEW });
        return;
      }
      // Fit the content's bounding box into the canvas with some breathing
      // room, capped at 2x so a single lonely atom doesn't blow up huge.
      const PADDING = 60;
      const contentW = Math.max(1, maxX - minX);
      const contentH = Math.max(1, maxY - minY);
      const availW = Math.max(50, canvasSize.width - PADDING * 2);
      const availH = Math.max(50, canvasSize.height - PADDING * 2);
      const scale = Math.min(2, availW / contentW, availH / contentH);
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      set({
        view: {
          scale,
          tx: canvasSize.width / 2 - centerX * scale,
          ty: canvasSize.height / 2 - centerY * scale,
        },
      });
    },

    pasteFragment: (fragment) => {
      const hasAtoms = Object.keys(fragment.molecule.atoms).length > 0;
      const hasAnnotations = fragment.annotations.length > 0;
      const hasCycles = (fragment.molecule.cycles?.length ?? 0) > 0;
      if (!hasAtoms && !hasAnnotations && !hasCycles) return;

      const { molecule, annotations, view, canvasSize } = get();

      // Bounding box of the incoming fragment across both atoms and
      // annotation anchor points, so placement works even for an
      // annotation-only copy (e.g. just a reaction arrow, no structure).
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const a of Object.values(fragment.molecule.atoms)) {
        minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x);
        minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
      }
      for (const ann of fragment.annotations) {
        if (ann.kind === "arrow") {
          minX = Math.min(minX, ann.x1, ann.x2); maxX = Math.max(maxX, ann.x1, ann.x2);
          minY = Math.min(minY, ann.y1, ann.y2); maxY = Math.max(maxY, ann.y1, ann.y2);
        } else if (ann.kind === "orbital") {
          minX = Math.min(minX, ann.x - ann.size); maxX = Math.max(maxX, ann.x + ann.size);
          minY = Math.min(minY, ann.y - ann.size); maxY = Math.max(maxY, ann.y + ann.size);
        } else {
          minX = Math.min(minX, ann.x); maxX = Math.max(maxX, ann.x + ann.width);
          minY = Math.min(minY, ann.y); maxY = Math.max(maxY, ann.y + ann.height);
        }
      }
      for (const cycle of fragment.molecule.cycles ?? []) {
        minX = Math.min(minX, cycle.centre.x - cycle.radius);
        maxX = Math.max(maxX, cycle.centre.x + cycle.radius);
        minY = Math.min(minY, cycle.centre.y - cycle.radius);
        maxY = Math.max(maxY, cycle.centre.y + cycle.radius);
      }

      const baseBox = M.boundingBox(molecule);
      let dx = 0;
      let dy = 0;
      if (baseBox) {
        // Drop the pasted fragment just to the right of whatever's already drawn.
        const margin = 60;
        dx = baseBox.maxX + margin - minX;
        dy = (baseBox.minY + baseBox.maxY) / 2 - (minY + maxY) / 2;
      } else {
        // Canvas is empty: center on whatever's actually visible right now.
        const viewCenterX = (canvasSize.width / 2 - view.tx) / view.scale;
        const viewCenterY = (canvasSize.height / 2 - view.ty) / view.scale;
        dx = viewCenterX - (minX + maxX) / 2;
        dy = viewCenterY - (minY + maxY) / 2;
      }

      const before: Snapshot = { molecule, annotations };
      const { mol: mergedMol, newAtomIds, idMap } = M.insertMolecule(molecule, fragment.molecule, dx, dy);

      const nextAnnotations: Record<string, Annotation> = { ...annotations };
      const newAnnotationIds: string[] = [];
      for (const ann of fragment.annotations) {
        const id = nextId();
        newAnnotationIds.push(id);
        const translated: Annotation =
          ann.kind === "arrow"
            ? { ...ann, id, x1: ann.x1 + dx, y1: ann.y1 + dy, x2: ann.x2 + dx, y2: ann.y2 + dy }
            : { ...ann, id, x: ann.x + dx, y: ann.y + dy };
        if (translated.kind === "text" && translated.coefficientFor?.length) {
          // A pasted/template coefficient names the *incoming* atom ids;
          // insertMolecule minted fresh ones, so re-point it at the copy.
          // Drop references whose structure wasn't part of the fragment.
          const coefficientFor = translated.coefficientFor
            .map((atomId) => idMap[atomId])
            .filter((atomId): atomId is string => !!atomId);
          const remapped: TextAnnotation = { ...translated, coefficientFor };
          if (coefficientFor.length === 0) delete remapped.coefficientFor;
          nextAnnotations[id] = remapped;
        } else {
          nextAnnotations[id] = translated;
        }
      }

      set({
        molecule: mergedMol,
        annotations: nextAnnotations,
        past: [...get().past, before].slice(-HISTORY_LIMIT),
        future: [],
        selected: new Set(newAtomIds),
        selectedAnnotationIds: new Set(newAnnotationIds),
        hasUnsavedChanges: true,
      });
    },

    saveUserTemplate: (label) => {
      const { molecule, annotations, selected, selectedAnnotationIds, userTemplates } = get();
      const trimmed = label.trim();
      if (selected.size === 0 && selectedAnnotationIds.size === 0) return;
      if (trimmed.length === 0) return;
      const fragmentMolecule = M.extractFragment(molecule, selected);
      const fragmentAnnotations = Object.values(annotations).filter((a) => selectedAnnotationIds.has(a.id));
      set({ userTemplates: addUserTemplate(userTemplates, trimmed, fragmentMolecule, fragmentAnnotations) });
    },

    deleteUserTemplate: (id) => {
      set({ userTemplates: removeUserTemplate(get().userTemplates, id) });
    },

    importUserTemplates: (templates) => {
      set({ userTemplates: addImportedUserTemplates(get().userTemplates, templates) });
    },

    markOnboardingSeen: () => {
      set({ hasSeenOnboarding: true });
      try {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
      } catch {
        // localStorage unavailable — the tour will just reappear next
        // session, which is a harmless (if mildly repetitive) fallback.
      }
    },

    dismissCanvasTip: () => {
      set({ canvasTipDismissed: true });
      try {
        localStorage.setItem(CANVAS_TIP_STORAGE_KEY, "1");
      } catch {
        // Same trade-off as the tour flag: it may reappear next session.
      }
    },

    groupSelection: () => {
      const s = get();
      const cycleIds = s.selectedCycleId ? [s.selectedCycleId] : [];
      const expanded = expandGroupSelection(s.groups, s.selected, s.selectedAnnotationIds, cycleIds);
      const total = expanded.atomIds.size + expanded.annotationIds.size + expanded.cycleIds.size;
      if (total < 2) return null;

      // Absorbing an existing group re-homes its members rather than
      // nesting groups, so an object is always in exactly one group.
      const touched = groupsTouching(s.groups, expanded.atomIds, expanded.annotationIds, expanded.cycleIds);
      const touchedIds = new Set(touched.map((group) => group.id));
      const group: ObjectGroup = {
        id: `group-${nextId()}`,
        atomIds: [...expanded.atomIds],
        annotationIds: [...expanded.annotationIds],
        cycleIds: [...expanded.cycleIds],
      };
      set({
        groups: [...(s.groups ?? []).filter((candidate) => !touchedIds.has(candidate.id)), group],
        past: [...s.past, { molecule: s.molecule, annotations: s.annotations, groups: s.groups }].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
        selected: expanded.atomIds,
        selectedAnnotationIds: expanded.annotationIds,
        selectedCycleId: expanded.cycleIds.size === 1 ? [...expanded.cycleIds][0] : null,
      });
      get().announce("a11y.grouped", { count: total });
      return group.id;
    },

    ungroupSelection: () => {
      const s = get();
      const cycleIds = s.selectedCycleId ? [s.selectedCycleId] : [];
      const touched = groupsTouching(s.groups, s.selected, s.selectedAnnotationIds, cycleIds);
      if (touched.length === 0) return 0;
      const touchedIds = new Set(touched.map((group) => group.id));
      const groups = (s.groups ?? []).filter((group) => !touchedIds.has(group.id));
      set({
        groups,
        past: [...s.past, { molecule: s.molecule, annotations: s.annotations, groups: s.groups }].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      });
      get().announce("a11y.ungrouped", { count: touched.length });
      return touched.length;
    },

    bringToFront: () => get().restackSelection("front"),
    sendToBack: () => get().restackSelection("back"),
    bringForward: () => get().restackSelection("forward"),
    sendBackward: () => get().restackSelection("backward"),
    restackSelection: (mode) => {
      const s = get();
      const cycleIds = s.selectedCycleId ? [s.selectedCycleId] : [];
      const expanded = expandGroupSelection(s.groups, s.selected, s.selectedAnnotationIds, cycleIds);
      if (expanded.annotationIds.size === 0 && expanded.cycleIds.size === 0) return;

      const annotationList = Object.values(s.annotations);
      const cycleList = s.molecule.cycles ?? [];
      const annotations = restackByZOrder(annotationList, expanded.annotationIds, mode);
      const cycles = restackByZOrder(cycleList, expanded.cycleIds, mode);
      const annotationsChanged = annotations !== annotationList;
      const cyclesChanged = cycles !== cycleList;
      if (!annotationsChanged && !cyclesChanged) return;

      const nextAnnotations = annotationsChanged
        ? Object.fromEntries(annotations.map((annotation) => [annotation.id, annotation]))
        : s.annotations;
      let molecule = s.molecule;
      if (cyclesChanged) {
        molecule = { ...molecule };
        if (cycles.length > 0) molecule.cycles = cycles;
        else delete molecule.cycles;
      }
      set({
        molecule,
        annotations: nextAnnotations,
        past: [...s.past, { molecule: s.molecule, annotations: s.annotations, groups: s.groups }].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
      });
      const key =
        mode === "front"
          ? "a11y.broughtToFront"
          : mode === "back"
            ? "a11y.sentToBack"
            : mode === "forward"
              ? "a11y.broughtForward"
              : "a11y.sentBackward";
      get().announce(key);
    },

    rotateSelection: (deltaDeg) => {
      const { molecule, selected, selectedAnnotationIds, selectedCycleId } = get();
      const radians = (deltaDeg * Math.PI) / 180;
      const expanding = selected.size > 0;
      const expanded = expandGroupSelection(
        get().groups,
        expanding ? selected : [],
        expanding ? selectedAnnotationIds : [],
        expanding && selectedCycleId ? [selectedCycleId] : []
      );
      const ids = expanding ? [...expanded.atomIds] : Object.keys(molecule.atoms);
      if (ids.length === 0) return;
      let sx = 0;
      let sy = 0;
      for (const id of ids) {
        sx += molecule.atoms[id].x;
        sy += molecule.atoms[id].y;
      }
      const center = { x: sx / ids.length, y: sy / ids.length };
      commitDocument((mol, anns) => {
        let nextMol = M.rotateAtoms(mol, ids, center, radians);
        if (expanded.cycleIds.size > 0) {
          nextMol = {
            ...nextMol,
            cycles: (nextMol.cycles ?? []).map((cycle) =>
              expanded.cycleIds.has(cycle.id) ? { ...cycle, centre: rotateAround(cycle.centre, center, radians) } : cycle
            ),
          };
        }
        if (expanded.annotationIds.size === 0) return { molecule: nextMol, annotations: anns };
        const nextAnns = { ...anns };
        for (const id of expanded.annotationIds) {
          if (nextAnns[id]) nextAnns[id] = rotateAnnotation(nextAnns[id], center, radians);
        }
        return { molecule: nextMol, annotations: nextAnns };
      });
    },

    mirrorSelection: (axis) => {
      const { molecule, selected, selectedAnnotationIds, selectedCycleId } = get();
      const expanding = selected.size > 0;
      const expanded = expandGroupSelection(
        get().groups,
        expanding ? selected : [],
        expanding ? selectedAnnotationIds : [],
        expanding && selectedCycleId ? [selectedCycleId] : []
      );
      const ids = expanding ? [...expanded.atomIds] : Object.keys(molecule.atoms);
      if (ids.length === 0) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const id of ids) {
        const a = molecule.atoms[id];
        minX = Math.min(minX, a.x);
        maxX = Math.max(maxX, a.x);
        minY = Math.min(minY, a.y);
        maxY = Math.max(maxY, a.y);
      }
      const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
      commitDocument((mol, anns) => {
        let nextMol = M.mirrorAtoms(mol, ids, axis);
        if (expanded.cycleIds.size > 0) {
          nextMol = {
            ...nextMol,
            cycles: (nextMol.cycles ?? []).map((cycle) =>
              expanded.cycleIds.has(cycle.id)
                ? {
                    ...cycle,
                    centre:
                      axis === "horizontal"
                        ? { x: 2 * center.x - cycle.centre.x, y: cycle.centre.y }
                        : { x: cycle.centre.x, y: 2 * center.y - cycle.centre.y },
                  }
                : cycle
            ),
          };
        }
        if (expanded.annotationIds.size === 0) return { molecule: nextMol, annotations: anns };
        const nextAnns = { ...anns };
        for (const id of expanded.annotationIds) {
          if (nextAnns[id]) nextAnns[id] = mirrorAnnotation(nextAnns[id], center, axis);
        }
        return { molecule: nextMol, annotations: nextAnns };
      });
    },

    // Align/distribute, unlike rotate, don't fall back to "the whole
    // molecule" when nothing's selected — snapping every fragment in the
    // drawing onto one line is a drastic, surprising thing to do by
    // accident. The sidebar disables these buttons until enough separate
    // fragments are selected (2+ to align, 3+ to distribute); these are a
    // no-op below that anyway (see alignAtoms/distributeAtoms), so this is
    // just an extra guard against calling them too early.
    alignSelection: (mode) => {
      const { molecule, selected } = get();
      if (M.connectedComponents(molecule, [...selected]).length < 2) return;
      commit((mol) => M.alignAtoms(mol, [...selected], mode));
    },

    distributeSelection: (axis) => {
      const { molecule, selected } = get();
      if (M.connectedComponents(molecule, [...selected]).length < 3) return;
      commit((mol) => M.distributeAtoms(mol, [...selected], axis));
    },

    separateOverlappingStructures: () => {
      // commit() returns the same molecule (and therefore records no undo
      // step) when nothing actually overlaps.
      commit((mol) => M.separateOverlappingFragments(mol));
    },

    cleanUpSelection: () => {
      const { molecule, selected } = get();
      const ids = selected.size > 0 ? [...selected] : Object.keys(molecule.atoms);
      if (ids.length === 0) return;
      commit((mol) => M.cleanUpAtoms(mol, ids, snapStepRadians(get().snapAngleDegrees)));
    },

    moveAtomsTransient: (moves) => {
      set((s) => {
        const moved = M.moveAtoms(s.molecule, moves);
        // Grouped annotations/cycles ride along with the atoms. The delta is
        // taken from the first moved atom's old -> new position, which is the
        // same rigid translation for every atom in a move drag.
        let dx = 0;
        let dy = 0;
        for (const id in moves) {
          const old = s.molecule.atoms[id];
          if (old) {
            dx = moves[id].x - old.x;
            dy = moves[id].y - old.y;
            break;
          }
        }
        if ((dx === 0 && dy === 0) || !s.groups || s.groups.length === 0) {
          return { molecule: moved, hasUnsavedChanges: true };
        }
        const groups = groupsTouching(s.groups, Object.keys(moves), [], []);
        if (groups.length === 0) return { molecule: moved, hasUnsavedChanges: true };
        const annotationIds = new Set(groups.flatMap((group) => group.annotationIds));
        const cycleIds = new Set(groups.flatMap((group) => group.cycleIds));
        const annotations = { ...s.annotations };
        for (const id of annotationIds) {
          const annotation = annotations[id];
          if (!annotation) continue;
          annotations[id] =
            annotation.kind === "arrow"
              ? { ...annotation, x1: annotation.x1 + dx, y1: annotation.y1 + dy, x2: annotation.x2 + dx, y2: annotation.y2 + dy }
              : { ...annotation, x: annotation.x + dx, y: annotation.y + dy };
        }
        const cycles = (moved.cycles ?? []).map((cycle) =>
          cycleIds.has(cycle.id) ? { ...cycle, centre: { x: cycle.centre.x + dx, y: cycle.centre.y + dy } } : cycle
        );
        return { molecule: { ...moved, cycles }, annotations, hasUnsavedChanges: true };
      });
    },

    moveCatalyticCycleTransient: (cycleId, centre, moves) => {
      set((s) => {
        const moved = M.moveAtoms(s.molecule, moves);
        const original = (s.molecule.cycles ?? []).find((candidate) => candidate.id === cycleId);
        const dx = original ? centre.x - original.centre.x : 0;
        const dy = original ? centre.y - original.centre.y : 0;
        const groups = s.groups ? groupsTouching(s.groups, [], [], [cycleId]) : [];
        const annotationIds = new Set(groups.flatMap((group) => group.annotationIds));
        const cycleIds = new Set(groups.flatMap((group) => group.cycleIds));
        const annotations = { ...s.annotations };
        for (const id of annotationIds) {
          const annotation = annotations[id];
          if (!annotation) continue;
          annotations[id] =
            annotation.kind === "arrow"
              ? { ...annotation, x1: annotation.x1 + dx, y1: annotation.y1 + dy, x2: annotation.x2 + dx, y2: annotation.y2 + dy }
              : { ...annotation, x: annotation.x + dx, y: annotation.y + dy };
        }
        return {
          molecule: {
            ...moved,
            cycles: (moved.cycles ?? []).map((candidate) =>
              candidate.id === cycleId
                ? { ...candidate, centre }
                : cycleIds.has(candidate.id)
                  ? { ...candidate, centre: { x: candidate.centre.x + dx, y: candidate.centre.y + dy } }
                  : candidate
            ),
          },
          annotations,
          hasUnsavedChanges: true,
        };
      });
    },

    setCycleRadiusTransient: (cycleId, radius) => {
      const clamped = Math.max(20, Math.min(1_000_000, Number.isFinite(radius) ? radius : 100));
      set((s) => ({
        molecule: {
          ...s.molecule,
          cycles: (s.molecule.cycles ?? []).map((candidate) =>
            candidate.id === cycleId ? { ...candidate, radius: clamped } : candidate
          ),
        },
        hasUnsavedChanges: true,
      }));
    },

    commitCheckpoint: (before) => {
      set((s) => ({ past: [...s.past, before].slice(-HISTORY_LIMIT), future: [] }));
    },

    snapshotBefore: () => {
      const { molecule, annotations } = get();
      return { molecule, annotations };
    },

    addTextAnnotation: (p) => {
      const id = nextId();
      const ann: TextAnnotation = {
        id,
        kind: "text",
        x: p.x,
        y: p.y,
        width: DEFAULT_TEXT_WIDTH,
        height: DEFAULT_TEXT_HEIGHT,
        html: "",
        fontSize: DEFAULT_FONT_SIZE,
      };
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      return id;
    },

    addArrowAnnotation: (p1, p2, variant, barb, headSize, dashed, headStyle, tailStyle, shaftStyle, arc) => {
      const id = nextId();
      const asArc = !!arc && isCurvedVariant(variant);
      const curvature = defaultCurvature(Math.hypot(p2.x - p1.x, p2.y - p1.y), asArc);
      const ann: ArrowAnnotation = { id, kind: "arrow", x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, variant, curvature, barb, headSize };
      if (asArc) ann.arc = true;
      if (dashed) ann.dashed = true;
      if (headStyle) ann.headStyle = headStyle;
      if (tailStyle) ann.tailStyle = tailStyle;
      if (shaftStyle) ann.shaftStyle = shaftStyle;
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      return id;
    },

    addBracketAnnotation: (p, variant, facing) => {
      const id = nextId();
      const ann: BracketAnnotation = {
        id,
        kind: "bracket",
        x: p.x,
        y: p.y,
        width: DEFAULT_BRACKET_WIDTH,
        height: DEFAULT_BRACKET_HEIGHT,
        variant,
        facing,
      };
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      return id;
    },

    /**
     * Places an open + close bracket as a matched pair from one drag gesture:
     * the dragged rectangle becomes the enclosed region, with an open
     * bracket hugging its left edge and a close bracket hugging its right
     * edge (both hooking inward), sized to the rectangle's height. A
     * near-zero drag (an effective click) falls back to a reasonable
     * default gap/height instead of a degenerate sliver-sized pair — same
     * reasoning as the single arrow tool's near-zero-drag fallback.
     * The two are otherwise ordinary independent annotations from this
     * point on — each has its own id, and its own resize handle/drag once
     * placed, with no ongoing link between them.
     */
    addBracketPair: (corner1, corner2, variant) => {
      const { left, right, top, height } = bracketPairLayout(corner1, corner2);

      const openId = nextId();
      const closeId = nextId();
      const open: BracketAnnotation = {
        id: openId, kind: "bracket",
        x: left - DEFAULT_BRACKET_WIDTH, y: top, width: DEFAULT_BRACKET_WIDTH, height,
        variant, facing: "open",
      };
      const close: BracketAnnotation = {
        id: closeId, kind: "bracket",
        x: right, y: top, width: DEFAULT_BRACKET_WIDTH, height,
        variant, facing: "close",
      };
      commitAnnotations((anns) => ({ ...anns, [openId]: open, [closeId]: close }));
      return { openId, closeId };
    },

    /**
     * Places a graphics-primitive shape (rectangle/ellipse/line) from the
     * dragged rectangle's corners, normalized so width/height are always
     * positive regardless of drag direction. For "line" the box stores the
     * two endpoints' relative offset, so a dragged diagonal survives exactly
     * (see ShapeAnnotation's doc comment). A near-zero drag (a plain click)
     * falls back to a sensible default box/horizontal line — same reasoning
     * as the arrow/bracket tools' fallbacks.
     */
    addShapeAnnotation: (corner1, corner2, variant, filled) => {
      const id = nextId();
      const dragged = Math.hypot(corner2.x - corner1.x, corner2.y - corner1.y) > 8;
      let x: number, y: number, width: number, height: number;
      if (!dragged) {
        // Click: a default box centered on the click (or a default-length
        // horizontal line, since a line's "box" is its endpoint offset).
        if (variant === "line") {
          x = corner1.x - (BOND_LEN * 1.5) / 2;
          y = corner1.y;
          width = BOND_LEN * 1.5;
          height = 0;
        } else {
          x = corner1.x - DEFAULT_SHAPE_WIDTH / 2;
          y = corner1.y - DEFAULT_SHAPE_HEIGHT / 2;
          width = DEFAULT_SHAPE_WIDTH;
          height = DEFAULT_SHAPE_HEIGHT;
        }
      } else {
        x = Math.min(corner1.x, corner2.x);
        y = Math.min(corner1.y, corner2.y);
        width = Math.abs(corner2.x - corner1.x);
        height = Math.abs(corner2.y - corner1.y);
      }
      const ann: ShapeAnnotation = { id, kind: "shape", x, y, width, height, variant, filled };
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      return id;
    },

    /**
     * Places an orbital from the drag gesture: the nucleus sits where the
     * drag started, and the vector to the release point sets both the lobe
     * length (clamped) and the axis angle — one gesture places a correctly
     * oriented orbital, the same way an arrow drag sets length + direction.
     * A near-zero drag falls back to the default size pointing right.
     */
    addOrbitalAnnotation: (center, point, variant, filled) => {
      const id = nextId();
      const dragged = dist(center, point) > 8;
      const size = dragged ? Math.min(MAX_ORBITAL_SIZE, Math.max(MIN_ORBITAL_SIZE, dist(center, point))) : DEFAULT_ORBITAL_SIZE;
      const angle = dragged && variant !== "s" ? (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI : 0;
      const ann: OrbitalAnnotation = { id, kind: "orbital", x: center.x, y: center.y, size, angle, variant, filled };
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      return id;
    },

    /**
     * Places a TLC plate from the dragged rectangle's corners, normalized to
     * positive width/height. A near-zero drag falls back to a default
     * portrait plate centered on the click — the shape you'd start from on a
     * real bench, not a sliver.
     */
    addTlcPlate: (corner1, corner2) => {
      const id = nextId();
      const dragged = Math.hypot(corner2.x - corner1.x, corner2.y - corner1.y) > 8;
      const x = dragged ? Math.min(corner1.x, corner2.x) : corner1.x - DEFAULT_TLC_WIDTH / 2;
      const y = dragged ? Math.min(corner1.y, corner2.y) : corner1.y - DEFAULT_TLC_HEIGHT / 2;
      const width = dragged ? Math.max(MIN_SHAPE_SIZE, Math.abs(corner2.x - corner1.x)) : DEFAULT_TLC_WIDTH;
      const height = dragged ? Math.max(MIN_SHAPE_SIZE, Math.abs(corner2.y - corner1.y)) : DEFAULT_TLC_HEIGHT;
      const ann: TlcPlateAnnotation = { id, kind: "tlc", x, y, width, height, spots: [] };
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      return id;
    },

    /**
     * Spots a TLC plate at the given canvas point (converted to the plate's
     * fractional spot coordinates). Outside the plate — even slightly —
     * returns null and places nothing: a spot on the bench top is a
     * mistake, not a wish.
     */
    addTlcSpot: (id, p) => {
      const ann = get().annotations[id];
      if (!ann || ann.kind !== "tlc") return null;
      if (!pointInRect(p, ann)) return null;
      const { fx, fy } = tlcPointToFractions(ann, p);
      const spot: TlcSpot = { fx, fy, r: DEFAULT_TLC_SPOT_R };
      commitAnnotations((anns) => {
        const plate = anns[id];
        if (!plate || plate.kind !== "tlc") return anns;
        return { ...anns, [id]: { ...plate, spots: [...plate.spots, spot] } };
      });
      return spot;
    },

    /** Removes the spot nearest to `p` (within TLC_SPOT_GRAB_RADIUS), so a
     * click with the right modifier undoes a misplaced spotting without
     * needing pixel-perfect aim. Returns whether anything was removed. */
    removeNearestTlcSpot: (id, p) => {
      const ann = get().annotations[id];
      if (!ann || ann.kind !== "tlc" || ann.spots.length === 0) return false;
      let bestIdx = -1;
      let bestD = Infinity;
      ann.spots.forEach((spot, i) => {
        const pos = tlcSpotPosition(ann, spot);
        const d = dist(pos, p);
        if (d < bestD) {
          bestD = d;
          bestIdx = i;
        }
      });
      if (bestIdx < 0 || bestD > TLC_SPOT_GRAB_RADIUS) return false;
      commitAnnotations((anns) => {
        const plate = anns[id];
        if (!plate || plate.kind !== "tlc") return anns;
        return { ...anns, [id]: { ...plate, spots: plate.spots.filter((_, i) => i !== bestIdx) } };
      });
      return true;
    },

    /** Removes one spot by index. The per-spot × button and Shift+click on
     * a spot both use this; returns true when a spot was removed. */
    removeTlcSpot: (id, spotIndex) => {
      const ann = get().annotations[id];
      if (!ann || ann.kind !== "tlc" || !ann.spots[spotIndex]) return false;
      commitAnnotations((anns) => {
        const plate = anns[id];
        if (!plate || plate.kind !== "tlc" || !plate.spots[spotIndex]) return anns;
        return { ...anns, [id]: { ...plate, spots: plate.spots.filter((_, i) => i !== spotIndex) } };
      });
      return true;
    },

    /** Moves an existing TLC spot to canvas point `p`, recomputing its
     * fractional coordinates (clamped to the plate). Used to drag a spotted
     * sample around after it's been placed. */
    moveTlcSpot: (id, spotIndex, p) => {
      const ann = get().annotations[id];
      if (!ann || ann.kind !== "tlc") return;
      const spot = ann.spots[spotIndex];
      if (!spot) return;
      const { fx, fy } = tlcPointToFractions(ann, p);
      commitAnnotations((anns) => {
        const plate = anns[id];
        if (!plate || plate.kind !== "tlc" || !plate.spots[spotIndex]) return anns;
        const next = [...plate.spots];
        next[spotIndex] = { ...spot, fx, fy };
        return { ...anns, [id]: { ...plate, spots: next } };
      });
    },

    /**
     * Deliberately doesn't just call addBracketPair() + addTextAnnotation()
     * in sequence \u2014 each of those calls commitAnnotations itself, which
     * would split this into two separate undo steps (the person would need
     * two undos to remove one charge bracket). Building all three
     * annotations here and committing them together keeps it atomic, same
     * reasoning as addBracketPair batching its open+close pair.
     *
     * Padding and label position are fixed defaults, not configurable \u2014
     * same as every other annotation this store creates (addPlusAnnotation,
     * addReagentText, ...): a reasonable starting point the person can drag
     * to taste afterward, not a placement the store needs to get exactly
     * right up front.
     */
    addChargeBracket: (atomIds) => {
      const { molecule } = get();
      const atoms: Atom[] = [...atomIds].map((id) => molecule.atoms[id]).filter((a): a is Atom => !!a);
      if (atoms.length === 0) return null;

      const minX = Math.min(...atoms.map((a) => a.x));
      const maxX = Math.max(...atoms.map((a) => a.x));
      const minY = Math.min(...atoms.map((a) => a.y));
      const maxY = Math.max(...atoms.map((a) => a.y));

      const { left, right, top, height } = bracketPairLayout(
        { x: minX - CHARGE_BRACKET_PADDING, y: minY - CHARGE_BRACKET_PADDING },
        { x: maxX + CHARGE_BRACKET_PADDING, y: maxY + CHARGE_BRACKET_PADDING },
      );

      const openId = nextId();
      const closeId = nextId();
      const labelId = nextId();
      const open: BracketAnnotation = {
        id: openId, kind: "bracket",
        x: left - DEFAULT_BRACKET_WIDTH, y: top, width: DEFAULT_BRACKET_WIDTH, height,
        variant: "square", facing: "open",
      };
      const close: BracketAnnotation = {
        id: closeId, kind: "bracket",
        x: right, y: top, width: DEFAULT_BRACKET_WIDTH, height,
        variant: "square", facing: "close",
      };
      const label: TextAnnotation = {
        id: labelId,
        kind: "text",
        x: right + DEFAULT_BRACKET_WIDTH + CHARGE_LABEL_GAP,
        y: top - CHARGE_LABEL_HEIGHT * 0.7,
        width: CHARGE_LABEL_WIDTH,
        height: CHARGE_LABEL_HEIGHT,
        html: "",
        fontSize: DEFAULT_FONT_SIZE,
      };

      commitAnnotations((anns) => ({ ...anns, [openId]: open, [closeId]: close, [labelId]: label }));
      set({ selectedAnnotationIds: new Set([labelId]), editingTextId: labelId });
      return { openId, closeId, labelId };
    },

    createSGroup: (atomIds, type, opts) => {
      const { molecule, annotations } = get();
      const ids = [...new Set(atomIds)].filter((id) => !!molecule.atoms[id]);
      if (ids.length === 0) return null;
      const atomSet = new Set(ids);
      const bondIds = sgroupBondIds(molecule, atomSet);

      let nextAnnotations = annotations;
      let bracketIds = (opts?.bracketAnnotationIds ?? []).filter(
        (id) => annotations[id]?.kind === "bracket",
      );
      if (bracketIds.length === 0) {
        const atoms = ids.map((id) => molecule.atoms[id]);
        const minX = Math.min(...atoms.map((a) => a.x));
        const maxX = Math.max(...atoms.map((a) => a.x));
        const minY = Math.min(...atoms.map((a) => a.y));
        const maxY = Math.max(...atoms.map((a) => a.y));
        const padding = 24;
        const { left, right, top, height } = bracketPairLayout(
          { x: minX - padding, y: minY - padding },
          { x: maxX + padding, y: maxY + padding },
        );
        const variant = opts?.bracketVariant ?? "square";
        const openId = nextId();
        const closeId = nextId();
        const open: BracketAnnotation = {
          id: openId, kind: "bracket",
          x: left - DEFAULT_BRACKET_WIDTH, y: top, width: DEFAULT_BRACKET_WIDTH, height,
          variant, facing: "open",
        };
        const close: BracketAnnotation = {
          id: closeId, kind: "bracket",
          x: right, y: top, width: DEFAULT_BRACKET_WIDTH, height,
          variant, facing: "close",
        };
        nextAnnotations = { ...annotations, [openId]: open, [closeId]: close };
        bracketIds = [openId, closeId];
      }

      const id = nextId();
      const variant = opts?.bracketVariant ?? "square";
      const group: SGroup = {
        id,
        type,
        atomIds: ids,
        bracketStyle: variant === "paren" ? "round" : variant === "curly" ? "curly" : "square",
        bracketAnnotationIds: bracketIds,
      };
      if (bondIds.length > 0) group.bondIds = bondIds;
      const subscript = opts?.subscript ?? DEFAULT_SGROUP_SUBSCRIPT[type];
      if (subscript) group.subscript = subscript;
      if (opts?.label) group.label = opts.label;

      set((s) => ({
        molecule: { ...s.molecule, sgroups: { ...s.molecule.sgroups, [id]: group } },
        annotations: nextAnnotations,
        past: [...s.past, { molecule: s.molecule, annotations: s.annotations }].slice(-HISTORY_LIMIT),
        future: [],
        hasUnsavedChanges: true,
        selected: atomSet,
        selectedAnnotationIds: new Set(bracketIds),
      }));
      return id;
    },

    updateSGroup: (id, patch) => {
      commit((mol) => {
        const sg = mol.sgroups?.[id];
        if (!sg) return mol;
        const next: SGroup = { ...sg };
        if (patch.type !== undefined) next.type = patch.type;
        if (patch.subscript !== undefined) {
          if (patch.subscript) next.subscript = patch.subscript;
          else delete next.subscript;
        }
        if (patch.label !== undefined) {
          if (patch.label) next.label = patch.label;
          else delete next.label;
        }
        if (next.type === sg.type && next.subscript === sg.subscript && next.label === sg.label) return mol;
        return { ...mol, sgroups: { ...mol.sgroups, [id]: next } };
      });
    },

    deleteSGroup: (id) => {
      commit((mol) => {
        if (!mol.sgroups?.[id]) return mol;
        const sgroups = { ...mol.sgroups };
        delete sgroups[id];
        if (Object.keys(sgroups).length > 0) return { ...mol, sgroups };
        const next = { ...mol };
        delete next.sgroups;
        return next;
      });
    },

    addSelectionToSGroup: (id) => {
      const { selected } = get();
      if (selected.size === 0) return;
      commit((mol) => {
        const sg = mol.sgroups?.[id];
        if (!sg) return mol;
        const atomIds = [...new Set([...sg.atomIds, ...selected])].filter((atomId) => !!mol.atoms[atomId]);
        if (atomIds.length === sg.atomIds.length) return mol;
        const bondIds = sgroupBondsTouching(mol, atomIds, sg.bondIds ?? []);
        const next: SGroup = { ...sg, atomIds };
        if (bondIds.length > 0) next.bondIds = bondIds;
        else delete next.bondIds;
        return { ...mol, sgroups: { ...mol.sgroups, [id]: next } };
      });
    },

    removeSelectionFromSGroup: (id) => {
      const { selected } = get();
      if (selected.size === 0) return;
      commit((mol) => {
        const sg = mol.sgroups?.[id];
        if (!sg) return mol;
        const atomIds = sg.atomIds.filter((atomId) => !selected.has(atomId));
        if (atomIds.length === sg.atomIds.length) return mol;
        if (atomIds.length === 0) {
          const sgroups = { ...mol.sgroups };
          delete sgroups[id];
          if (Object.keys(sgroups).length > 0) return { ...mol, sgroups };
          const next = { ...mol };
          delete next.sgroups;
          return next;
        }
        const bondIds = sgroupBondsTouching(mol, atomIds, sg.bondIds ?? []);
        const next: SGroup = { ...sg, atomIds };
        if (bondIds.length > 0) next.bondIds = bondIds;
        else delete next.bondIds;
        return { ...mol, sgroups: { ...mol.sgroups, [id]: next } };
      });
    },

    toggleHapticBond: (atomIds) => {
      const { molecule } = get();
      const resolved = M.resolveHapticSelection(molecule, atomIds);
      if (!resolved) return false;
      const existing = M.findHapticBond(molecule, resolved.metalAtomId, resolved.ringAtomIds);
      if (existing) {
        commit((mol) => M.deleteHapticBond(mol, existing.id));
      } else {
        commit((mol) => M.addHapticBond(mol, nextId(), resolved.metalAtomId, resolved.ringAtomIds));
      }
      return true;
    },

    toggleAromaticRingDisplay: (atomIds) => {
      const { molecule } = get();
      const existing = M.findAromaticRingDisplay(molecule, atomIds);
      if (existing) {
        commit((mol) => M.deleteAromaticRingDisplay(mol, existing.id));
      } else {
        commit((mol) => M.addAromaticRingDisplay(mol, nextId(), atomIds));
      }
    },

    /**
     * The reaction-scheme "+" stamp: an ordinary bold text annotation (not
     * a new annotation kind) placed centered on the click point, for
     * joining reactants/products in a scheme ("A + B -> C"). Left as a
     * plain, independently-editable text box afterward — same as any other
     * text annotation.
     */
    addPlusAnnotation: (p) => {
      const id = nextId();
      const ann: TextAnnotation = {
        id,
        kind: "text",
        x: p.x - PLUS_BOX_WIDTH / 2,
        y: p.y - PLUS_BOX_HEIGHT / 2,
        width: PLUS_BOX_WIDTH,
        height: PLUS_BOX_HEIGHT,
        html: "<b>+</b>",
        fontSize: PLUS_FONT_SIZE,
      };
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      return id;
    },

    /**
     * Creates an empty, immediately-editable text box positioned just above
     * the midpoint of the single currently-selected reaction arrow — the
     * conventional place to write reagents/conditions. This is a one-time
     * positioning convenience: the new text box is an ordinary independent
     * text annotation with no lasting link to the arrow, so moving the
     * arrow afterward won't drag the text with it. No-op (returns null)
     * unless exactly one arrow annotation is selected.
     */
    addReagentText: () => {
      const { annotations, selectedAnnotationIds } = get();
      if (selectedAnnotationIds.size !== 1) return null;
      const [onlyId] = selectedAnnotationIds;
      const arrow = annotations[onlyId];
      if (!arrow || arrow.kind !== "arrow") return null;

      const midX = (arrow.x1 + arrow.x2) / 2;
      const midY = (arrow.y1 + arrow.y2) / 2;
      const id = nextId();
      const ann: TextAnnotation = {
        id,
        kind: "text",
        x: midX - DEFAULT_TEXT_WIDTH / 2,
        y: midY - DEFAULT_TEXT_HEIGHT - REAGENT_TEXT_GAP_ABOVE_ARROW,
        width: DEFAULT_TEXT_WIDTH,
        height: DEFAULT_TEXT_HEIGHT,
        html: "",
        fontSize: DEFAULT_FONT_SIZE,
      };
      commitAnnotations((anns) => ({ ...anns, [id]: ann }));
      set({ selectedAnnotationIds: new Set([id]), editingTextId: id });
      return id;
    },

    updateTextHtml: (id, html) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "text") return s;
        return {
          annotations: { ...s.annotations, [id]: { ...ann, html } },
          // See hasUnsavedChangesInTransientAnnotationEdit above.
          hasUnsavedChanges: true,
        };
      });
    },

    updateTextSize: (id, width, height) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "text") return s;
        if (ann.width === width && ann.height === height) return s;
        return {
          annotations: { ...s.annotations, [id]: { ...ann, width, height } },
          // See hasUnsavedChangesInTransientAnnotationEdit above.
          hasUnsavedChanges: true,
        };
      });
    },

    updateTextFontSize: (id, fontSize) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "text") return anns;
        return { ...anns, [id]: { ...ann, fontSize } };
      });
    },

    stepTextFontSize: (id, delta) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "text") return anns;
        const next = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, ann.fontSize + delta));
        if (next === ann.fontSize) return anns;
        return { ...anns, [id]: { ...ann, fontSize: next } };
      });
    },

    updateBracketSize: (id, width, height) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "bracket") return s;
        if (ann.width === width && ann.height === height) return s;
        return {
          annotations: { ...s.annotations, [id]: { ...ann, width, height } },
          // See hasUnsavedChangesInTransientAnnotationEdit above.
          hasUnsavedChanges: true,
        };
      });
    },

    setBracketStyleOf: (id, variant, facing) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "bracket") return anns;
        return { ...anns, [id]: { ...ann, variant, facing } };
      });
    },

    updateShapeSize: (id, width, height) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "shape") return s;
        const w = Math.max(MIN_SHAPE_SIZE, width);
        const h = Math.max(MIN_SHAPE_SIZE, height);
        if (ann.width === w && ann.height === h) return s;
        return {
          annotations: { ...s.annotations, [id]: { ...ann, width: w, height: h } },
          // See hasUnsavedChangesInTransientAnnotationEdit above.
          hasUnsavedChanges: true,
        };
      });
    },

    /** TLC plate resize — same transient contract as updateShapeSize, but
     * for the plate (whose spots ride along in fractional coordinates). */
    updateTlcSize: (id, width, height) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "tlc") return s;
        const w = Math.max(MIN_SHAPE_SIZE, width);
        const h = Math.max(MIN_SHAPE_SIZE, height);
        if (ann.width === w && ann.height === h) return s;
        return {
          annotations: { ...s.annotations, [id]: { ...ann, width: w, height: h } },
          hasUnsavedChanges: true,
        };
      });
    },

    setShapeStyleOf: (id, variant, filled) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "shape") return anns;
        return { ...anns, [id]: { ...ann, variant, filled } };
      });
    },

    /** Live orbital rotate/resize from the view's one handle: the handle
     * sits at the orbital's axis tip, so one drag does both (angle from the
     * handle's direction, size from its distance). "s" orbitals are round —
     * their angle is normalized to 0 so it can't drift meaninglessly. */
    updateOrbitalTransformTransient: (id, size, angle) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "orbital") return s;
        const nextSize = Math.min(MAX_ORBITAL_SIZE, Math.max(MIN_ORBITAL_SIZE, size));
        const nextAngle = ann.variant === "s" ? 0 : angle;
        if (ann.size === nextSize && ann.angle === nextAngle) return s;
        return {
          annotations: { ...s.annotations, [id]: { ...ann, size: nextSize, angle: nextAngle } },
          // See hasUnsavedChangesInTransientAnnotationEdit above.
          hasUnsavedChanges: true,
        };
      });
    },

    setOrbitalStyleOf: (id, variant, filled) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "orbital") return anns;
        // Switching to/from "s" resets the angle — a circle has no axis, and
        // coming back from "s" at angle 0 is the natural restart.
        const angle = variant === "s" ? 0 : ann.angle;
        return { ...anns, [id]: { ...ann, variant, filled, angle } };
      });
    },

    moveAnnotationTransient: (id, p) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann) return s;
        // Everything anchored at an (x, y) origin — text boxes, brackets,
        // shapes, TLC plates (spots ride along in fractional coords), and
        // orbitals (x/y is the nucleus) — just translates.
        if (ann.kind !== "arrow") {
          return {
            annotations: { ...s.annotations, [id]: { ...ann, x: p.x, y: p.y } },
            // See hasUnsavedChangesInTransientAnnotationEdit above.
            hasUnsavedChanges: true,
          };
        }
        // Arrow: `p` here is the new position of the arrow's start point;
        // the whole segment translates together, keeping its shape.
        const dx = p.x - ann.x1;
        const dy = p.y - ann.y1;
        return {
          annotations: {
            ...s.annotations,
            [id]: { ...ann, x1: ann.x1 + dx, y1: ann.y1 + dy, x2: ann.x2 + dx, y2: ann.y2 + dy },
          },
        };
      });
    },

    /**
     * Moves several annotations together as a group while dragging (e.g.
     * one is grabbed while multiple are selected). `origins` is a snapshot
     * of each annotation as it was at drag start, and (dx, dy) is the total
     * offset from that start — computing from the fixed origin each call
     * (rather than accumulating deltas) avoids any drift across renders.
     */
    moveAnnotationsTransient: (origins, dx, dy) => {
      set((s) => {
        const next = { ...s.annotations };
        for (const id in origins) {
          if (!(id in next)) continue;
          const orig = origins[id];
          next[id] =
            orig.kind === "arrow"
              ? { ...orig, x1: orig.x1 + dx, y1: orig.y1 + dy, x2: orig.x2 + dx, y2: orig.y2 + dy }
              : { ...orig, x: orig.x + dx, y: orig.y + dy };

        }
        // Grouped atoms/cycles move with the annotations. Their drag-start
        // positions are snapshotted once per origins object (see the
        // WeakMap's doc comment), so every pointermove applies the same
        // absolute offset without drift.
        let groupOrigins = annotationGroupDragOrigins.get(origins);
        if (!groupOrigins) {
          const groups = s.groups ? groupsTouching(s.groups, [], Object.keys(origins), []) : [];
          const atoms: Record<string, Point> = {};
          const cycles: Record<string, Point> = {};
          const atomIds = new Set(groups.flatMap((group) => group.atomIds));
          const cycleIds = new Set(groups.flatMap((group) => group.cycleIds));
          for (const id of atomIds) {
            const atom = s.molecule.atoms[id];
            if (atom) atoms[id] = { x: atom.x, y: atom.y };
          }
          for (const cycle of s.molecule.cycles ?? []) {
            if (cycleIds.has(cycle.id)) cycles[cycle.id] = cycle.centre;
          }
          groupOrigins = { atoms, cycles };
          annotationGroupDragOrigins.set(origins, groupOrigins);
        }
        const atomMoves: Record<string, Point> = {};
        for (const id in groupOrigins.atoms) {
          atomMoves[id] = { x: groupOrigins.atoms[id].x + dx, y: groupOrigins.atoms[id].y + dy };
        }
        const molecule =
          Object.keys(atomMoves).length > 0 || Object.keys(groupOrigins.cycles).length > 0
            ? {
                ...M.moveAtoms(s.molecule, atomMoves),
                cycles: (s.molecule.cycles ?? []).map((cycle) =>
                  groupOrigins!.cycles[cycle.id]
                    ? {
                        ...cycle,
                        centre: {
                          x: groupOrigins!.cycles[cycle.id].x + dx,
                          y: groupOrigins!.cycles[cycle.id].y + dy,
                        },
                      }
                    : cycle
                ),
              }
            : s.molecule;
        return { annotations: next, molecule, hasUnsavedChanges: true };
      });
    },

    updateArrowEndpointTransient: (id, which, p) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "arrow") return s;
        return {
          annotations: {
            ...s.annotations,
            [id]: which === "start" ? { ...ann, x1: p.x, y1: p.y } : { ...ann, x2: p.x, y2: p.y },
          },
        };
      });
    },

    updateArrowCurvatureTransient: (id, curvature) => {
      set((s) => {
        const ann = s.annotations[id];
        if (!ann || ann.kind !== "arrow") return s;
        return {
          annotations: { ...s.annotations, [id]: { ...ann, curvature } },
          // See hasUnsavedChangesInTransientAnnotationEdit above.
          hasUnsavedChanges: true,
        };
      });
    },

    setArrowVariantOf: (id, variant) => {
      const { arrowArc } = get();
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        // A straight arrow turned curved takes the shape the picker shows.
        const becomesArc = arrowArc && isCurvedVariant(variant) && !isCurvedVariant(ann.variant);
        return { ...anns, [id]: { ...(becomesArc ? reshapeArrow(ann, true) : ann), variant } };
      });
    },

    setArrowArcOf: (id, arc) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        const variant = isCurvedVariant(ann.variant) ? ann.variant : ("curved" as const);
        return { ...anns, [id]: { ...reshapeArrow(ann, arc), variant } };
      });
    },

    setArrowBarbOf: (id, barb) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        return { ...anns, [id]: { ...ann, barb } };
      });
    },

    setArrowHeadSizeOf: (id, headSize) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        return { ...anns, [id]: { ...ann, headSize } };
      });
    },

    setArrowDashedOf: (id, dashed) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        return { ...anns, [id]: { ...ann, dashed } };
      });
    },

    setArrowHeadStyleOf: (id, style) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        return { ...anns, [id]: { ...ann, headStyle: style === "auto" ? undefined : style } };
      });
    },

    setArrowTailStyleOf: (id, style) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        return { ...anns, [id]: { ...ann, tailStyle: style === "auto" ? undefined : style } };
      });
    },

    setArrowShaftStyleOf: (id, style) => {
      commitAnnotations((anns) => {
        const ann = anns[id];
        if (!ann || ann.kind !== "arrow") return anns;
        return { ...anns, [id]: { ...ann, shaftStyle: style === "auto" ? undefined : style } };
      });
    },

    deleteAnnotation: (id) => {
      commitAnnotations((anns) => {
        if (!(id in anns)) return anns;
        const next = { ...anns };
        delete next[id];
        return next;
      });
      set((s) => {
        const nextSelected = new Set(s.selectedAnnotationIds);
        nextSelected.delete(id);
        return {
          selectedAnnotationIds: nextSelected,
          editingTextId: s.editingTextId === id ? null : s.editingTextId,
        };
      });
    },

    deleteAnnotations: (ids) => {
      if (ids.size === 0) return;
      commitAnnotations((anns) => {
        let changed = false;
        const next = { ...anns };
        ids.forEach((id) => {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        });
        return changed ? next : anns;
      });
      set((s) => ({
        selectedAnnotationIds: new Set(),
        editingTextId: s.editingTextId && ids.has(s.editingTextId) ? null : s.editingTextId,
      }));
    },

    undo: () => {
      if (get().embedReadOnly) return;
      const { past, molecule, annotations, groups, future, selected, selectedAnnotationIds, selectedCycleId } = get();
      if (past.length === 0) return;
      const prev = past[past.length - 1];
      set({
        molecule: prev.molecule,
        annotations: prev.annotations,
        // A drag snapshot omits groups because moving never changes them;
        // keep the current ones in that case.
        groups: prev.groups ?? groups,
        // The snapshot can remove objects the current selection still names
        // (undoing an import, a generated reaction, a delete). A selection id
        // with no atom/annotation behind it makes later graph walks — group
        // detection in the context menu, for one — dereference undefined, so
        // drop the stale half here rather than at every consumer.
        selected: new Set([...selected].filter((id) => !!prev.molecule.atoms[id])),
        selectedAnnotationIds: new Set(
          [...selectedAnnotationIds].filter((id) => !!prev.annotations[id])
        ),
        selectedCycleId:
          selectedCycleId && prev.molecule.cycles?.some((cycle) => cycle.id === selectedCycleId)
            ? selectedCycleId
            : null,
        past: past.slice(0, -1),
        future: [{ molecule, annotations, groups }, ...future],
      });
    },

    redo: () => {
      if (get().embedReadOnly) return;
      const { future, molecule, annotations, groups, past, selected, selectedAnnotationIds, selectedCycleId } = get();
      if (future.length === 0) return;
      const next = future[0];
      set({
        molecule: next.molecule,
        annotations: next.annotations,
        groups: next.groups ?? groups,
        selected: new Set([...selected].filter((id) => !!next.molecule.atoms[id])),
        selectedAnnotationIds: new Set(
          [...selectedAnnotationIds].filter((id) => !!next.annotations[id])
        ),
        selectedCycleId:
          selectedCycleId && next.molecule.cycles?.some((cycle) => cycle.id === selectedCycleId)
            ? selectedCycleId
            : null,
        future: future.slice(1),
        past: [...past, { molecule, annotations, groups }],
      });
    },

    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,
  };
});
