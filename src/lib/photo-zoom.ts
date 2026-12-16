/** Zooming a photo that fills a box: the sums behind src/components/product-photos.tsx. Pure. */

export interface ZoomView {
  scale: number;
  /** How far the photo's middle is from the box's middle, in pixels. */
  x: number;
  y: number;
}

export const MAX_ZOOM = 5;

/** Keeps the zoomed photo covering the box: it cannot be dragged off the screen. */
export function clampPan(v: ZoomView, box: { width: number; height: number }): ZoomView {
  const mx = (box.width * (v.scale - 1)) / 2;
  const my = (box.height * (v.scale - 1)) / 2;
  return { scale: v.scale, x: Math.min(mx, Math.max(-mx, v.x)), y: Math.min(my, Math.max(-my, v.y)) };
}

/** Zooms to `scale`, keeping what is under (px, py) — measured from the box's middle — where it is. */
export function zoomAt(v: ZoomView, scale: number, px: number, py: number, box: { width: number; height: number }): ZoomView {
  const next = Math.min(MAX_ZOOM, Math.max(1, scale));
  if (next < 1.02) return { scale: 1, x: 0, y: 0 };
  const by = next / v.scale;
  return clampPan({ scale: next, x: px - (px - v.x) * by, y: py - (py - v.y) * by }, box);
}
