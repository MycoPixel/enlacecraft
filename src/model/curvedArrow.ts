import type { ArrowAnnotation, ArrowVariant, Point } from "../types/chemistry";

/**
 * Steepest angle an arc leaves its chord at, in radians. The drag handle
 * cannot get past ~1.97, so this only bites on a file or link that carries a
 * huge curvature, or once the two ends are dragged very close together.
 * Without it the control points run off to infinity as the angle nears π.
 */
const MAX_ARC_ANGLE = 2.2;

export function isCurvedVariant(variant: ArrowVariant): boolean {
  return variant === "curved" || variant === "curvedReverse";
}

/**
 * The angle, in radians, between an arc arrow's chord and its tangent at
 * either end. It is chosen so the arc's apex sits where the parabola's does
 * (half the curvature away from the chord), which is what lets an arrow
 * switch between the two shapes without moving.
 */
export function arcEndAngle(chord: number, curvature: number): number {
  const angle = 2 * Math.atan(curvature / (chord || 1));
  return Math.max(-MAX_ARC_ANGLE, Math.min(MAX_ARC_ANGLE, angle));
}

/**
 * The curvature a curved arrow starts with. The parabola keeps the
 * long-standing 0.22 × length. An arc starts taller, and on a short arrow much
 * taller: at 0.22 the two shapes are practically the same line, and it is the
 * extra height that turns the head towards its target.
 */
export function defaultCurvature(length: number, arc: boolean): number {
  if (!arc) return length * 0.22;
  const height = Math.max(15, Math.min(length * 0.3, 40));
  return Math.min(2 * height, length * 1.5);
}

/**
 * Switches an arrow between the two shapes. A height the user never touched
 * follows the new shape's default; one they set by hand is kept.
 */
export function reshapeArrow(ann: ArrowAnnotation, arc: boolean): ArrowAnnotation {
  const length = Math.hypot(ann.x2 - ann.x1, ann.y2 - ann.y1);
  const untouched = ann.curvature === undefined || Math.abs(ann.curvature - defaultCurvature(length, !!ann.arc)) < 0.01;
  const next = { ...ann };
  if (untouched) next.curvature = defaultCurvature(length, arc);
  if (arc) next.arc = true;
  else delete next.arc;
  return next;
}

export interface CurvedArrowGeometry {
  /** SVG path data for the shaft, from start to end. */
  d: string;
  /** Unit tangents at each end, both in the direction of travel. */
  startTangent: Point;
  endTangent: Point;
  /** Where the curvature drag handle sits. */
  handle: Point;
}

function unit(x: number, y: number): Point {
  const len = Math.hypot(x, y) || 1;
  return { x: x / len, y: y / len };
}

/**
 * Shape of a "curved" / "curvedReverse" arrow: a quadratic Bézier by default,
 * or, with `arc`, a cubic following a circular arc. A tall arc leaves and
 * arrives far more steeply than a parabola of the same height, so on a short
 * arrow the head still points at its target.
 */
export function curvedArrowGeometry(
  ann: Pick<ArrowAnnotation, "x1" | "y1" | "x2" | "y2" | "variant" | "curvature" | "arc">
): CurvedArrowGeometry {
  const { x1, y1, x2, y2 } = ann;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const bow = (ann.curvature ?? defaultCurvature(len, !!ann.arc)) * (ann.variant === "curvedReverse" ? -1 : 1);
  const handle = { x: (x1 + x2) / 2 + nx * bow, y: (y1 + y2) / 2 + ny * bow };

  if (!ann.arc) {
    // The tangent at either end of a quadratic points to or from its control.
    return {
      d: `M ${x1},${y1} Q ${handle.x},${handle.y} ${x2},${y2}`,
      startTangent: unit(handle.x - x1, handle.y - y1),
      endTangent: unit(x2 - handle.x, y2 - handle.y),
      handle,
    };
  }

  const angle = arcEndAngle(len, bow);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const startTangent = { x: ux * cos + nx * sin, y: uy * cos + ny * sin };
  const endTangent = { x: ux * cos - nx * sin, y: uy * cos - ny * sin };
  // Control-point distance for the standard cubic approximation of an arc.
  const reach = ((2 / 3) * len) / (1 + cos);
  return {
    d:
      `M ${x1},${y1} C ${x1 + startTangent.x * reach},${y1 + startTangent.y * reach} ` +
      `${x2 - endTangent.x * reach},${y2 - endTangent.y * reach} ${x2},${y2}`,
    startTangent,
    endTangent,
    handle,
  };
}
