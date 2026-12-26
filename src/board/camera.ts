/**
 * Moves the view between 2 places the way a steady camera operator would: it
 * pulls back a little, travels, and comes in again, at an even perceived
 * speed. After van Wijk and Nuij, "Smooth and efficient zooming and panning".
 */
import type { Camera } from './view';

const RHO = 1.25;

export type Travel = { ms: number; at: (t: number) => Camera };

export const ease = (t: number) =>
  t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;

export function travel(
  from: Camera,
  to: Camera,
  width: number,
  height: number
): Travel {
  const w0 = width / from.z;
  const w1 = width / to.z;
  const x0 = from.x + w0 / 2;
  const y0 = from.y + height / from.z / 2;
  const x1 = to.x + w1 / 2;
  const y1 = to.y + height / to.z / 2;
  const d = Math.hypot(x1 - x0, y1 - y0);
  const camera = (x: number, y: number, w: number): Camera => {
    const z = width / w;
    return { z, x: x - w / 2, y: y - height / z / 2 };
  };
  let length: number;
  let place: (s: number) => Camera;
  if (d < 1) {
    length = Math.abs(Math.log(w1 / w0)) / RHO;
    const way = w1 < w0 ? -1 : 1;
    place = (s) =>
      camera(x0 + (x1 - x0) * (length ? s / length : 1), y0, w0 * Math.exp(way * RHO * s));
  } else {
    const r2 = RHO * RHO;
    const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d * d) / (2 * w0 * r2 * d);
    const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d * d) / (2 * w1 * r2 * d);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
    const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    length = (r1 - r0) / RHO;
    place = (s) => {
      const u =
        (w0 / (r2 * d)) *
        (Math.cosh(r0) * Math.tanh(RHO * s + r0) - Math.sinh(r0));
      return camera(
        x0 + u * (x1 - x0),
        y0 + u * (y1 - y0),
        (w0 * Math.cosh(r0)) / Math.cosh(RHO * s + r0)
      );
    };
  }
  return {
    ms: Math.min(2600, Math.max(500, length * 950)),
    at: (t) => (t >= 1 ? to : t <= 0 ? from : place(ease(t) * length))
  };
}
