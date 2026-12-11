export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const NEAR = 25;
const JUMP = { least: 90, most: 120 };
const SWAY = (10 * Math.PI) / 180;
const TURN = Math.PI / 12;

export const isNear = (at: Point, pointer: Point): boolean => Math.hypot(at.x - pointer.x, at.y - pointer.y) <= NEAR;

export function fleeTo(at: Point, pointer: Point, bounds: Bounds, random: () => number = Math.random): Point {
  const length = JUMP.least + random() * (JUMP.most - JUMP.least);
  const dx = at.x - pointer.x;
  const dy = at.y - pointer.y;
  const away = dx === 0 && dy === 0 ? random() * 2 * Math.PI : Math.atan2(dy, dx);
  const heading = away + (random() * 2 - 1) * SWAY;
  const fits = (p: Point): boolean => p.x >= bounds.left && p.x <= bounds.right && p.y >= bounds.top && p.y <= bounds.bottom;

  for (let turn = 0; turn <= 12; turn++) {
    for (const side of turn === 0 ? [1] : [1, -1]) {
      const angle = heading + side * turn * TURN;
      const to = { x: at.x + length * Math.cos(angle), y: at.y + length * Math.sin(angle) };

      if (fits(to)) return to;
    }
  }

  const corners: Point[] = [bounds.left, bounds.right].flatMap((x) => [bounds.top, bounds.bottom].map((y) => ({ x, y })));

  return corners.reduce((best, corner) => (Math.hypot(corner.x - pointer.x, corner.y - pointer.y) > Math.hypot(best.x - pointer.x, best.y - pointer.y) ? corner : best));
}
