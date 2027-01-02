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

/**
 * Smooth exponential zoom helper compatible with both precision trackpads and stepped mouse wheels.
 */
export function smoothWheelZoom(
  currentZoom: number,
  deltaY: number,
  deltaMode = 0,
  minZoom = 0.6,
  maxZoom = 3.2,
): number {
  const raw = deltaMode === 1 ? deltaY * 28 : deltaY;
  const clamped = Math.max(-120, Math.min(120, raw));
  const next = currentZoom * Math.exp(-clamped * 0.0018);
  return Math.max(minZoom, Math.min(maxZoom, next));
}

// ============================================================================
// Hardware 24-bit Pixel Z-Buffer Polygon Renderer (Zero-Dependency WebGL)
// Eliminates Painter's Algorithm sorting glitches & zoom-in interpenetration.
// Falls back cleanly to Canvas 2D Painter's Algorithm if WebGL is unavailable.
// ============================================================================

export interface ZVert {
  x: number;
  y: number;
  z: number;
}

export interface ZPoly {
  pts: ReadonlyArray<ZVert>;
  fill: string;
  alpha?: number;
  stroke?: string;
  lineWidth?: number;
  /** Tiny NDC depth bias (>0 nudges toward camera, e.g. 0.001 for surface decals) */
  zBias?: number;
}

export interface ZBufferOptions {
  /** true if larger z is closer to the camera (default true); false if larger z is farther */
  largerZCloser?: boolean;
  /** Optional perspective camera distance in the same units as z for perspective-correct depth interpolation */
  camDist?: number;
  /** When false, suppresses per-face stroke lines in WebGL pass (default true: draws explicit strokes with depth test) */
  drawStrokes?: boolean;
}

type RGBA = [number, number, number, number];

const COLOR_CACHE = new Map<string, RGBA>();

function parseCssColor(css: string, alphaMul = 1): RGBA {
  let base = COLOR_CACHE.get(css);
  if (!base) {
    const s = css.trim();
    if (s.startsWith("#")) {
      const hex = s.slice(1);
      if (hex.length === 3) {
        base = [
          parseInt(hex[0] + hex[0], 16) / 255,
          parseInt(hex[1] + hex[1], 16) / 255,
          parseInt(hex[2] + hex[2], 16) / 255,
          1,
        ];
      } else if (hex.length === 6) {
        base = [
          parseInt(hex.slice(0, 2), 16) / 255,
          parseInt(hex.slice(2, 4), 16) / 255,
          parseInt(hex.slice(4, 6), 16) / 255,
          1,
        ];
      } else if (hex.length === 8) {
        base = [
          parseInt(hex.slice(0, 2), 16) / 255,
          parseInt(hex.slice(2, 4), 16) / 255,
          parseInt(hex.slice(4, 6), 16) / 255,
          parseInt(hex.slice(6, 8), 16) / 255,
        ];
      } else {
        base = [0.6, 0.65, 0.72, 1];
      }
    } else {
      const m = s.match(/rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+))?\s*\)/i);
      if (m) {
        base = [
          Math.min(1, Number(m[1]) / 255),
          Math.min(1, Number(m[2]) / 255),
          Math.min(1, Number(m[3]) / 255),
          m[4] !== undefined ? Math.min(1, Math.max(0, Number(m[4]))) : 1,
        ];
      } else {
        base = [0.6, 0.65, 0.72, 1];
      }
    }
    if (COLOR_CACHE.size > 4096) COLOR_CACHE.clear();
    COLOR_CACHE.set(css, base);
  }
  const a = Math.max(0, Math.min(1, base[3] * alphaMul));
  return [base[0], base[1], base[2], a];
}

// Fast triangle index decomposition supporting triangles, convex polygons, and arbitrary simple concave polygons (ear-clipping).
function triangulate2D(pts: ReadonlyArray<ZVert>): number[] {
  const n = pts.length;
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];
  if (n === 4) {
    // Handle both convex quads and occasional concave 4-gons
    const cross = (i: number, j: number, k: number) =>
      (pts[j].x - pts[i].x) * (pts[k].y - pts[i].y) - (pts[j].y - pts[i].y) * (pts[k].x - pts[i].x);
    const c0 = cross(3, 0, 1);
    const c1 = cross(0, 1, 2);
    const c2 = cross(1, 2, 3);
    const c3 = cross(2, 3, 0);
    const sameSign = (c0 >= 0 && c1 >= 0 && c2 >= 0 && c3 >= 0) || (c0 <= 0 && c1 <= 0 && c2 <= 0 && c3 <= 0);
    if (sameSign) return [0, 1, 2, 0, 2, 3];
    // Split at the reflex vertex diagonal
    if ((c1 >= 0) !== (c0 >= 0) || (c3 >= 0) !== (c0 >= 0)) return [1, 2, 3, 1, 3, 0];
    return [0, 1, 2, 0, 2, 3];
  }

  // Deduplicate near-identical consecutive vertices
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const prev = idx.length > 0 ? pts[idx[idx.length - 1]] : null;
    if (!prev || Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y) > 1e-4) {
      idx.push(i);
    }
  }
  if (idx.length > 2) {
    const first = pts[idx[0]];
    const last = pts[idx[idx.length - 1]];
    if (Math.abs(first.x - last.x) + Math.abs(first.y - last.y) <= 1e-4) {
      idx.pop();
    }
  }
  const m = idx.length;
  if (m < 3) return [];
  if (m === 3) return [idx[0], idx[1], idx[2]];

  // Signed area & quick convexity check
  let area2 = 0;
  let posCross = 0;
  let negCross = 0;
  for (let i = 0; i < m; i++) {
    const a = pts[idx[i]];
    const b = pts[idx[(i + 1) % m]];
    const c = pts[idx[(i + 2) % m]];
    area2 += a.x * b.y - b.x * a.y;
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cr > 1e-5) posCross++;
    else if (cr < -1e-5) negCross++;
  }
  if (Math.abs(area2) < 1e-5) return [];

  // Convex fast path
  if (posCross === 0 || negCross === 0) {
    const out: number[] = [];
    const root = idx[0];
    for (let i = 1; i < m - 1; i++) {
      out.push(root, idx[i], idx[i + 1]);
    }
    return out;
  }

  // Ear-clipping for concave polygons (e.g. Geneva wheels, recessed linkages, toothed disks)
  const orient = area2 > 0 ? 1 : -1;
  const pointInTri = (p: ZVert, a: ZVert, b: ZVert, c: ZVert): boolean => {
    const d1 = ((p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y)) * orient;
    const d2 = ((p.x - c.x) * (b.y - c.y) - (b.x - c.x) * (p.y - c.y)) * orient;
    const d3 = ((p.x - a.x) * (c.y - a.y) - (c.x - a.x) * (p.y - a.y)) * orient;
    return d1 >= -1e-5 && d2 >= -1e-5 && d3 >= -1e-5;
  };

  const out: number[] = [];
  const work = idx.slice();
  let guard = m * m + 16;
  while (work.length > 3 && guard-- > 0) {
    let earFound = false;
    const len = work.length;
    for (let i = 0; i < len; i++) {
      const prevIdx = work[(i + len - 1) % len];
      const currIdx = work[i];
      const nextIdx = work[(i + 1) % len];
      const a = pts[prevIdx];
      const b = pts[currIdx];
      const c = pts[nextIdx];
      const cr = ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * orient;
      if (cr <= 1e-6) continue;

      let contains = false;
      for (let j = 0; j < len; j++) {
        const testIdx = work[j];
        if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) continue;
        if (pointInTri(pts[testIdx], a, b, c)) {
          contains = true;
          break;
        }
      }
      if (!contains) {
        out.push(prevIdx, currIdx, nextIdx);
        work.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) {
      // Fallback for mildly self-intersecting / degenerate projected silhouettes
      out.push(work[0], work[1], work[2]);
      work.splice(1, 1);
    }
  }
  if (work.length === 3) {
    out.push(work[0], work[1], work[2]);
  }
  return out;
}

interface SharedGL {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  vbo: WebGLBuffer;
  aPos: number;
  aColor: number;
  buf: Float32Array;
}

let sharedGL: SharedGL | null | undefined = undefined;

function getSharedGL(): SharedGL | null {
  if (sharedGL !== undefined) {
    if (sharedGL && sharedGL.gl.isContextLost()) {
      sharedGL = undefined;
    } else {
      return sharedGL;
    }
  }
  if (typeof document === "undefined") {
    sharedGL = null;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      depth: true,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      sharedGL = null;
      return null;
    }

    const vsSrc = `
      attribute vec4 a_pos;
      attribute vec4 a_color;
      varying vec4 v_color;
      void main() {
        gl_Position = a_pos;
        v_color = a_color;
      }
    `;
    const fsSrc = `
      precision mediump float;
      varying vec4 v_color;
      void main() {
        gl_FragColor = vec4(v_color.rgb * v_color.a, v_color.a);
      }
    `;

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      sharedGL = null;
      return null;
    }

    const program = gl.createProgram();
    if (!program) {
      sharedGL = null;
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      sharedGL = null;
      return null;
    }

    const vbo = gl.createBuffer();
    if (!vbo) {
      sharedGL = null;
      return null;
    }

    const aPos = gl.getAttribLocation(program, "a_pos");
    const aColor = gl.getAttribLocation(program, "a_color");

    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);

    sharedGL = {
      canvas,
      gl,
      program,
      vbo,
      aPos,
      aColor,
      buf: new Float32Array(8 * 16384),
    };
    return sharedGL;
  } catch {
    sharedGL = null;
    return null;
  }
}

/**
 * Renders 3D projected polygons using a shared hardware 24-bit WebGL Z-Buffer and composites
 * the anti-aliased result directly onto the target 2D canvas context.
 * Opaque geometry writes exact per-pixel depth; translucent geometry is depth-sorted and blended
 * cleanly against the depth buffer. Falls back to Canvas 2D Painter's Algorithm if WebGL is unavailable.
 */
export function renderPolysZBuffer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  polys: ReadonlyArray<ZPoly>,
  opts: ZBufferOptions = {},
): void {
  if (polys.length === 0 || w <= 0 || h <= 0) return;

  const largerZCloser = opts.largerZCloser ?? true;
  const camDist = opts.camDist ?? 0;
  const drawStrokes = opts.drawStrokes ?? true;

  const engine = getSharedGL();
  if (!engine) {
    // Graceful Canvas 2D fallback (Painter's Algorithm)
    const sorted = polys.map((poly) => {
      let sumZ = 0;
      for (let i = 0; i < poly.pts.length; i++) sumZ += poly.pts[i].z;
      return { poly, depth: sumZ / Math.max(1, poly.pts.length) };
    });
    sorted.sort((a, b) => (largerZCloser ? a.depth - b.depth : b.depth - a.depth));
    for (let i = 0; i < sorted.length; i++) {
      const { poly } = sorted[i];
      if (poly.pts.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(poly.pts[0].x, poly.pts[0].y);
      for (let j = 1; j < poly.pts.length; j++) ctx.lineTo(poly.pts[j].x, poly.pts[j].y);
      ctx.closePath();
      fillAndSealFace(ctx, poly.fill, poly.stroke, poly.lineWidth, poly.alpha ?? 1);
    }
    return;
  }

  const { gl, canvas, program, vbo, aPos, aColor } = engine;
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }

  // Compute global frame depth bounds for maximum 24-bit depth buffer precision
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 0; i < polys.length; i++) {
    const pts = polys[i].pts;
    for (let j = 0; j < pts.length; j++) {
      const z = pts[j].z;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
  }
  if (!Number.isFinite(zMin) || !Number.isFinite(zMax)) return;
  const zSpanRaw = Math.max(1e-3, zMax - zMin);
  const zPad = zSpanRaw * 0.03 + 0.5;
  zMin -= zPad;
  zMax += zPad;
  const invSpan = 1.92 / (zMax - zMin);
  const invW = 2 / w;
  const invH = 2 / h;
  const usePerspW = camDist > 1e-3;

  const ensureCap = (neededFloats: number) => {
    if (engine.buf.length >= neededFloats) return;
    let nextCap = engine.buf.length;
    while (nextCap < neededFloats) nextCap *= 2;
    const grown = new Float32Array(nextCap);
    grown.set(engine.buf);
    engine.buf = grown;
  };

  let offset = 0;
  const pushVert = (v: ZVert, r: number, g: number, b: number, a: number, zBias: number) => {
    ensureCap(offset + 8);
    const nx = v.x * invW - 1;
    const ny = 1 - v.y * invH;
    let nz = largerZCloser ? 0.96 - (v.z - zMin) * invSpan : -0.96 + (v.z - zMin) * invSpan;
    if (zBias !== 0) nz = Math.max(-0.995, Math.min(0.995, nz - zBias));
    let wClip = 1;
    if (usePerspW) {
      const d = largerZCloser ? camDist - v.z : v.z;
      wClip = Math.max(0.15, d / camDist);
    }
    const buf = engine.buf;
    buf[offset] = nx * wClip;
    buf[offset + 1] = ny * wClip;
    buf[offset + 2] = nz * wClip;
    buf[offset + 3] = wClip;
    buf[offset + 4] = r;
    buf[offset + 5] = g;
    buf[offset + 6] = b;
    buf[offset + 7] = a;
    offset += 8;
  };

  const translucent: { poly: ZPoly; rgba: RGBA; avgZ: number }[] = [];
  const stroked: { poly: ZPoly; rgba: RGBA }[] = [];

  // Pass 1: pack opaque triangles
  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i];
    const pts = poly.pts;
    if (pts.length < 3) continue;
    const rgba = parseCssColor(poly.fill, poly.alpha ?? 1);
    if (rgba[3] < 0.004) continue;

    if (drawStrokes && poly.stroke) {
      const sRgba = parseCssColor(poly.stroke, poly.alpha ?? 1);
      if (sRgba[3] >= 0.02) stroked.push({ poly, rgba: sRgba });
    }

    if (rgba[3] < 0.985) {
      let sumZ = 0;
      for (let j = 0; j < pts.length; j++) sumZ += pts[j].z;
      translucent.push({ poly, rgba, avgZ: sumZ / pts.length });
      continue;
    }

    const tris = triangulate2D(pts);
    const bias = poly.zBias ?? 0;
    for (let t = 0; t < tris.length; t++) {
      pushVert(pts[tris[t]], rgba[0], rgba[1], rgba[2], rgba[3], bias);
    }
  }
  const opaqueVertCount = offset / 8;

  // Pass 2: pack depth-sorted translucent triangles (far to near)
  if (translucent.length > 0) {
    translucent.sort((a, b) => (largerZCloser ? a.avgZ - b.avgZ : b.avgZ - a.avgZ));
    for (let i = 0; i < translucent.length; i++) {
      const { poly, rgba } = translucent[i];
      const pts = poly.pts;
      const tris = triangulate2D(pts);
      const bias = poly.zBias ?? 0;
      for (let t = 0; t < tris.length; t++) {
        pushVert(pts[tris[t]], rgba[0], rgba[1], rgba[2], rgba[3], bias);
      }
    }
  }
  const transVertCount = offset / 8 - opaqueVertCount;

  // Pass 3: optional depth-tested contour edges (nudged slightly toward camera to avoid Z-fighting)
  const lineStartVert = offset / 8;
  if (drawStrokes && stroked.length > 0) {
    for (let i = 0; i < stroked.length; i++) {
      const { poly, rgba } = stroked[i];
      const pts = poly.pts;
      const n = pts.length;
      const bias = (poly.zBias ?? 0) + 0.0012;
      for (let j = 0; j < n; j++) {
        const a = pts[j];
        const b = pts[(j + 1) % n];
        pushVert(a, rgba[0], rgba[1], rgba[2], rgba[3], bias);
        pushVert(b, rgba[0], rgba[1], rgba[2], rgba[3], bias);
      }
    }
  }
  const lineVertCount = offset / 8 - lineStartVert;

  if (offset === 0) return;

  gl.viewport(0, 0, pw, ph);
  gl.clearColor(0, 0, 0, 0);
  gl.depthMask(true);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, engine.buf.subarray(0, offset), gl.STREAM_DRAW);

  const stride = 8 * 4;
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 4, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(aColor);
  gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, stride, 4 * 4);

  if (opaqueVertCount > 0) {
    gl.depthMask(true);
    gl.drawArrays(gl.TRIANGLES, 0, opaqueVertCount);
  }
  if (lineVertCount > 0) {
    gl.depthMask(false);
    gl.drawArrays(gl.LINES, lineStartVert, lineVertCount);
  }
  if (transVertCount > 0) {
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, opaqueVertCount, transVertCount);
  }
  gl.depthMask(true);

  ctx.drawImage(canvas, 0, 0, w, h);
}

/**
 * Generates shaded 3D UV-sphere ZPolys for chrome steel balls (bearings & ball screws)
 * so rolling balls participate natively in pixel-accurate Z-Buffer occlusion against cages and grooves.
 */
export function pushSphereZPolys(
  out: ZPoly[],
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  baseRgb: RGBTuple,
  projectFn: (x: number, y: number, z: number) => ZVert,
  transformNormalFn: (nx: number, ny: number, nz: number) => { x: number; y: number; z: number },
  opts?: {
    latSegs?: number;
    lonSegs?: number;
    specBoost?: number;
    yUp?: boolean;
    spinAngle?: number;
    markerRgb?: RGBTuple;
  },
): void {
  const latSegs = opts?.latSegs ?? 8;
  const lonSegs = opts?.lonSegs ?? 12;
  const spec = opts?.specBoost ?? 0.68;
  const yUp = opts?.yUp ?? true;
  const spin = opts?.spinAngle ?? 0;
  const cosS = Math.cos(spin);
  const sinS = Math.sin(spin);

  const ringPts: ZVert[][] = [];
  const ringNrm: { x: number; y: number; z: number }[][] = [];
  for (let lat = 0; lat <= latSegs; lat++) {
    const theta = (lat / latSegs) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const ptsRow: ZVert[] = [];
    const nrmRow: { x: number; y: number; z: number }[] = [];
    for (let lon = 0; lon <= lonSegs; lon++) {
      const phi = (lon / lonSegs) * Math.PI * 2;
      const lx = sinT * Math.cos(phi);
      const ly = cosT;
      const lz = sinT * Math.sin(phi);
      // Spin around Z axis for visual rolling feedback
      const nx = lx * cosS - ly * sinS;
      const ny = lx * sinS + ly * cosS;
      const nz = lz;
      ptsRow.push(projectFn(cx + nx * radius, cy + ny * radius, cz + nz * radius));
      nrmRow.push({ x: nx, y: ny, z: nz });
    }
    ringPts.push(ptsRow);
    ringNrm.push(nrmRow);
  }

  for (let lat = 0; lat < latSegs; lat++) {
    for (let lon = 0; lon < lonSegs; lon++) {
      const p00 = ringPts[lat][lon];
      const p10 = ringPts[lat + 1][lon];
      const p11 = ringPts[lat + 1][lon + 1];
      const p01 = ringPts[lat][lon + 1];
      const n0 = ringNrm[lat][lon];
      const n1 = ringNrm[lat + 1][lon + 1];
      const vn = transformNormalFn((n0.x + n1.x) * 0.5, (n0.y + n1.y) * 0.5, (n0.z + n1.z) * 0.5);
      if (vn.z < -0.35) continue;

      const isMarker = opts?.markerRgb && lat === Math.floor(latSegs / 2) && (lon === 0 || lon === Math.floor(lonSegs / 2));
      const rgb = isMarker && opts?.markerRgb ? opts.markerRgb : baseRgb;
      const fill = shadeStudioMetal(rgb, vn.x, vn.y, vn.z, isMarker ? 0.15 : spec, yUp);

      if (lat === 0) {
        out.push({ pts: [p00, p10, p11], fill });
      } else if (lat === latSegs - 1) {
        out.push({ pts: [p00, p10, p01], fill });
      } else {
        out.push({ pts: [p00, p10, p11, p01], fill });
      }
    }
  }
}
