import { describe, expect, test } from "vitest";
import { arcEndAngle, curvedArrowGeometry } from "./curvedArrow";

const base = { x1: 0, y1: 0, x2: 100, y2: 0, variant: "curved" as const, curvature: 40 };

/** Point at t = 0.5 of the cubic in an arc's path data. */
function apex(d: string) {
  const [ax, ay, bx, by, cx, cy, dx, dy] = d.match(/-?\d+(\.\d+)?(e-?\d+)?/g)!.map(Number);
  return { x: (ax + 3 * bx + 3 * cx + dx) / 8, y: (ay + 3 * by + 3 * cy + dy) / 8 };
}

describe("curvedArrowGeometry", () => {
  test("the default shape is still the same quadratic", () => {
    expect(curvedArrowGeometry(base).d).toBe("M 0,0 Q 50,40 100,0");
  });

  test("an arc is as tall as the parabola and keeps the same handle", () => {
    const parabola = curvedArrowGeometry(base);
    const arc = curvedArrowGeometry({ ...base, arc: true });
    expect(arc.handle).toEqual(parabola.handle);
    expect(apex(arc.d).x).toBeCloseTo(50);
    expect(apex(arc.d).y).toBeCloseTo(20);
  });

  test("an arc arrives more steeply than the parabola, mirrored at both ends", () => {
    const parabola = curvedArrowGeometry(base);
    const arc = curvedArrowGeometry({ ...base, arc: true });
    expect(Math.abs(arc.endTangent.y)).toBeGreaterThan(Math.abs(parabola.endTangent.y));
    expect(arc.startTangent.x).toBeCloseTo(arc.endTangent.x);
    expect(arc.startTangent.y).toBeCloseTo(-arc.endTangent.y);
    expect(arc.startTangent.y).toBeGreaterThan(0);
  });

  test("curvedReverse bows to the other side", () => {
    const arc = curvedArrowGeometry({ ...base, variant: "curvedReverse", arc: true });
    expect(apex(arc.d).y).toBeCloseTo(-20);
    expect(arc.endTangent.y).toBeGreaterThan(0);
  });

  test("a huge curvature or a zero-length arrow stays finite", () => {
    expect(arcEndAngle(10, 10_000)).toBe(2.2);
    expect(arcEndAngle(10, -10_000)).toBe(-2.2);
    for (const ann of [{ ...base, curvature: 10_000 }, { ...base, x2: 0 }]) {
      expect(curvedArrowGeometry({ ...ann, arc: true }).d).not.toMatch(/NaN|Infinity/);
    }
  });
});
