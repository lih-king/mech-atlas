export type RGBTuple = [number, number, number];

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Tri-light studio metallic shader (Key + Hemisphere Sky/Ground Fill + Grazing Fresnel Rim).
 * Set `yUp = true` when world/view +Y points upward on screen (`sy = cy - y`),
 * or `yUp = false` (default) when +Y points downward (`sy = cy + y`).
 */
export function shadeStudioMetal(
  base: RGBTuple,
  nx: number,
  ny: number,
  nz: number,
  specBoost = 0.4,
  yUp = false,
): string {
  const nLen = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / nLen;
  const uy = ny / nLen;
  const uz = nz / nLen;
  const upY = yUp ? uy : -uy;

  // Key light from top-right-front
  const lx = 0.44;
  const ly = yUp ? 0.62 : -0.62;
  const lz = 0.65;
  const ndl = Math.max(0, ux * lx + uy * ly + uz * lz);

  // Secondary cool fill light from left-top
  const fillDot = Math.max(0, -ux * 0.58 + upY * 0.42 + uz * 0.32) * 0.18;

  // Grazing back-rim highlight so dark silhouettes pop cleanly against any studio backdrop
  const fresnel = Math.pow(1 - Math.min(1, Math.abs(uz)), 2.3) * 0.16;

  // Dual-lobe Blinn-Phong metallic specular (crisp highlight + soft brushed sheen)
  const hx = lx;
  const hy = ly;
  const hz = lz + 1;
  const hLen = Math.hypot(hx, hy, hz) || 1;
  const ndh = Math.max(0, (ux * hx + uy * hy + uz * hz) / hLen);
  const specSharp = Math.pow(ndh, 28) * specBoost;
  const specBroad = Math.pow(ndh, 6) * (specBoost * 0.18);
  const spec = (specSharp + specBroad) * 255;

  // Sky-to-ground hemisphere ambient bounce
  const hemi = 0.31 + 0.08 * (0.5 + 0.5 * upY);
  const k = hemi + ndl * 0.64 + fillDot + fresnel;

  // Subtle cool tint in shadows, warm-white highlight in specular
  const shadowCool = (1 - ndl) * 5;
  const r = clampByte(base[0] * k + spec * 1.0 - shadowCool * 0.4);
  const g = clampByte(base[1] * k + spec * 0.99);
  const b = clampByte(base[2] * k + spec * 0.97 + shadowCool * 0.7);
  return `rgb(${r},${g},${b})`;
}

/**
 * Fills the current canvas polygon path and seals subpixel anti-aliasing seams
 * on smooth curved meshes without creating wireframe clutter.
 */
export function fillAndSealFace(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke?: string,
  lineWidth?: number,
  alpha = 1,
): void {
  const prevJoin = ctx.lineJoin;
  ctx.lineJoin = "round";
  if (alpha < 0.999) ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth ?? 0.75;
    ctx.stroke();
  } else if (alpha >= 0.95) {
    ctx.strokeStyle = fill;
    ctx.lineWidth = 0.58;
    ctx.stroke();
  }
  if (alpha < 0.999) ctx.globalAlpha = 1;
  ctx.lineJoin = prevJoin;
}

/**
 * Renders a unified Precision CAD Studio radial backdrop + subtle edge vignette
 * and optional soft elliptical floor contact shadow.
 */
export function drawStudioBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isDark: boolean,
  shadow?: { cx: number; cy: number; rx: number; ry: number },
): void {
  const grad = ctx.createRadialGradient(
    w * 0.5,
    h * 0.4,
    Math.min(w, h) * 0.05,
    w * 0.5,
    h * 0.52,
    Math.max(w, h) * 0.76,
  );
  if (isDark) {
    grad.addColorStop(0, "#152338");
    grad.addColorStop(0.55, "#0d1626");
    grad.addColorStop(1, "#070c16");
  } else {
    grad.addColorStop(0, "#f9fbfe");
    grad.addColorStop(0.58, "#eef4fb");
    grad.addColorStop(1, "#dfe9f4");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (shadow && shadow.rx > 2 && shadow.ry > 1) {
    ctx.save();
    ctx.translate(shadow.cx, shadow.cy);
    ctx.scale(1, shadow.ry / shadow.rx);
    const sg = ctx.createRadialGradient(0, 0, shadow.rx * 0.08, 0, 0, shadow.rx);
    sg.addColorStop(0, isDark ? "rgba(2, 6, 14, 0.52)" : "rgba(15, 28, 46, 0.16)");
    sg.addColorStop(0.6, isDark ? "rgba(2, 6, 14, 0.22)" : "rgba(15, 28, 46, 0.06)");
    sg.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(0, 0, shadow.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Draws a clamped, high-contrast rounded callout badge (with optional 3D anchor leader line)
 * so labels stay crisp and legible over any 3D mechanism.
 */
export function drawStudioCallout(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  boxX: number,
  boxY: number,
  text: string,
  accent: string,
  isDark: boolean,
  anchor?: { x: number; y: number },
  align: "left" | "center" | "right" = "center",
): void {
  ctx.save();
  ctx.font = '600 11.5px "Noto Sans SC", system-ui, -apple-system, sans-serif';
  const tw = ctx.measureText(text).width;
  const padX = 9;
  const boxW = tw + padX * 2;
  const boxH = 22;
  let left =
    align === "center" ? boxX - boxW * 0.5 : align === "right" ? boxX - boxW : boxX;
  left = Math.max(10, Math.min(w - boxW - 10, left));
  const top = Math.max(10, Math.min(h - boxH - 28, boxY - boxH * 0.5));
  const midY = top + boxH * 0.5;

  if (anchor) {
    const attachX =
      anchor.x < left ? left : anchor.x > left + boxW ? left + boxW : left + boxW * 0.5;
    const attachY =
      anchor.y < top ? top : anchor.y > top + boxH ? top + boxH : midY;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.lineTo(attachX, attachY);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = isDark ? "rgba(11, 18, 31, 0.88)" : "rgba(255, 255, 255, 0.92)";
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(left, top, boxW, boxH, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isDark ? "#f1f5f9" : "#0f172a";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left + padX, midY);
  ctx.restore();
}
