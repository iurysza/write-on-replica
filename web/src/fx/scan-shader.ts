// WebGL fragment shader for the Lab scan beam: a stationary, gl.scissor-clipped GPU layer
// locked 1:1 to editor pixels so refraction, liquid waves, and RGB chromatic aberration
// distort the real text with zero compositor-thread drift and <0.3ms/frame GPU cost.
// Works in both opaque and translucent windows (sampling transparent RGBA glyphs + masking #editor).

import type { Incoming } from '../types/json.ts';

export const SCAN_SPEEDS = ['slow', 'usual', 'fast'] as const;

export type ScanSpeed = (typeof SCAN_SPEEDS)[number];

export const SCAN_SPEED_CONFIG: Record<ScanSpeed, { pxPerSec: number; minMs: number; maxMs: number }> = {
  slow: { pxPerSec: 160, minMs: 1850, maxMs: 6500 },
  usual: { pxPerSec: 260, minMs: 1250, maxMs: 4500 },
  fast: { pxPerSec: 400, minMs: 850, maxMs: 3000 },
};

/** A scan speed preset the app knows, from a saved value (AppSettings.ScanSpeed agrees). */
export function scanSpeedFrom(raw: Incoming): ScanSpeed {
  return SCAN_SPEEDS.find((speed) => speed === raw) ?? 'usual';
}

export const SCAN_STRENGTHS = ['subtle', 'usual', 'vivid'] as const;

export type ScanStrength = (typeof SCAN_STRENGTHS)[number];

export const SCAN_STRENGTH_SCALE: Record<ScanStrength, number> = { subtle: 0.45, usual: 1.0, vivid: 1.55 };
const SCAN_STRIP_HALF: Record<ScanStrength, number> = { subtle: 28, usual: 42, vivid: 56 };

/** A scan glow preset the app knows, from a saved value (AppSettings.ScanStrength agrees). */
export function scanStrengthFrom(raw: Incoming): ScanStrength {
  return SCAN_STRENGTHS.find((strength) => strength === raw) ?? 'usual';
}

export const SCAN_STYLES = ['beam', 'liquid', 'prism'] as const;

export type ScanStyle = (typeof SCAN_STYLES)[number];

const SCAN_STYLE_INDEX: Record<ScanStyle, number> = { beam: 0, liquid: 1, prism: 2 };

/** A scan shader style the app knows, from a saved value (AppSettings.ScanStyle agrees). */
export function scanStyleFrom(raw: Incoming): ScanStyle {
  if (raw === 'aurora') return 'liquid';

  return SCAN_STYLES.find((style) => style === raw) ?? 'beam';
}

/** A vertical stretch of the page the scan sweeps over. */
export interface SweepBox {
  top: number;
  bottom: number;
}

export interface SweepPlan {
  frames: Keyframe[];
  duration: number;
  totalHeight: number;
}

/** A rectangle in viewport CSS px. */
export interface ScanRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A Retina capture of the page under the scan, as RGBA bytes. */
export interface ScanSnapshot {
  bytes: Uint8Array | null;
  width: number;
  height: number;
  rect: ScanRect | null;
}

/** The Lab's scan beam, drawn by a WebGL shader over the page. */
export interface ScanShader {
  start(): void;
  stop(): void;
  setStrength(level: ScanStrength): void;
  setStyle(style: ScanStyle): void;
  setSnapshot(snapshot: ScanSnapshot | null | undefined, options?: { immediate?: boolean }): void;
  clearSnapshot(): void;
  setCapturing(on: boolean): void;
}

type RGB = [number, number, number];

type UniformName =
  | 'time' | 'lab' | 'accent' | 'light' | 'translucent' | 'strength' | 'style'
  | 'beamY' | 'stripHalf' | 'canvasH' | 'snap' | 'hasSnap' | 'snapMix' | 'texel';

type Uniforms = Record<UniformName, WebGLUniformLocation | null>;

/** A WebGL scissor band in device pixels, measured from the bottom of the buffer. */
export interface ScissorBand {
  y: number;
  height: number;
}

/**
 * Computes WebGL bottom-up scissor `{ y, height }` in device pixels for a horizontal band
 * centered at `beamLocalY` (CSS px from canvas top) with half-height `stripHalf` (CSS px).
 */
export function scissorBand(beamLocalY: number, stripHalf: number, canvasHeightCss: number, dpr = 1): ScissorBand {
  const bufH = Math.max(1, Math.round(canvasHeightCss * dpr));
  const beamFromBottom = bufH - beamLocalY * dpr;
  const halfDev = Math.ceil(stripHalf * dpr) + 2;
  const y = Math.min(bufH, Math.max(0, Math.floor(beamFromBottom - halfDev)));
  const top = Math.min(bufH, Math.max(0, Math.ceil(beamFromBottom + halfDev)));

  return { y, height: Math.max(0, top - y) };
}

/**
 * Duration (ms) for the final reveal pass top-to-bottom across `totalHeight` px.
 * Deliberate and smooth (360 px/s, 900–1750ms) so the eye can follow the beam painting
 * each underline and fading each trim cut as it passes.
 */
export function revealDuration(totalHeight: number): number {
  return Math.min(1750, Math.max(900, Math.round((Math.max(1, totalHeight) / 360) * 1000)));
}

/**
 * Delay (ms) at which the reveal beam crosses a span at `spanTop` within `[top, bottom]`.
 */
export function revealDelay(spanTop: number, top: number, bottom: number, duration: number): number {
  const span = Math.max(1, bottom - top);
  const progress = Math.max(0, Math.min(1, (spanTop - top) / span));

  return Math.round(progress * duration);
}

/**
 * Builds height-proportional WAAPI keyframes and duration for sweeping `#scan` over `boxes`.
 * Small scopes (e.g. a single paragraph) stay calm via `minMs`, while taller scopes maintain
 * a steady vertical speed up to `maxMs`.
 */
export function sweepPlan(boxes: readonly SweepBox[] | null | undefined, origin = 0, speed: Incoming = 'usual'): SweepPlan | null {
  if (!boxes?.length) return null;
  const { pxPerSec, minMs, maxMs } = SCAN_SPEED_CONFIG[scanSpeedFrom(speed)];
  const heights = boxes.map((box) => Math.max(1, box.bottom - box.top));
  const totalHeight = heights.reduce((sum, height) => sum + height, 0);
  const duration = Math.min(maxMs, Math.max(minMs, Math.round((totalHeight / pxPerSec) * 1000)));
  const frames: Keyframe[] = [];
  let covered = 0;
  boxes.forEach((box, i) => {
    const startOffset = covered / totalHeight;
    covered += heights[i] ?? 0;
    const endOffset = covered / totalHeight;
    frames.push(
      { offset: startOffset, transform: `translateY(${box.top - origin}px)` },
      { offset: endOffset, transform: `translateY(${box.bottom - origin}px)` },
    );
  });

  return { frames, duration, totalHeight };
}

const VERTEX_SHADER = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Three optical text-distorting shaders grounded in --lab-rgb and --accent-rgb:
//   0 = Beam   (cylindrical glass-rod refraction + soft shoulder defocus blur + caustics)
//   1 = Liquid (2D fluid glass water-wave warp + frosted bokeh blur + iridescent caustics)
//   2 = Prism  (true RGB chromatic aberration split on the glyphs + travelling specular glint)
const FRAGMENT_SHADER = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform vec3 u_lab;
uniform vec3 u_accent;
uniform float u_light;
uniform float u_translucent;
uniform float u_strength;
uniform float u_style;
uniform float u_beamY;
uniform float u_stripHalf;
uniform float u_canvasH;
uniform sampler2D u_snap;
uniform float u_hasSnap;
uniform float u_snapMix;
uniform vec2 u_texel;

vec4 sampleSnap(vec2 uv) {
  return texture2D(u_snap, clamp(uv, vec2(0.001), vec2(0.999)));
}

vec4 sampleBlur(vec2 uv, float radiusCss) {
  if (radiusCss <= 0.08) return sampleSnap(uv);
  vec2 r = radiusCss * u_texel;
  vec2 d = r * 0.72;
  vec4 acc = sampleSnap(uv) * 0.24;
  acc += sampleSnap(uv + vec2( r.x,  0.0)) * 0.11;
  acc += sampleSnap(uv + vec2(-r.x,  0.0)) * 0.11;
  acc += sampleSnap(uv + vec2( 0.0,  r.y)) * 0.11;
  acc += sampleSnap(uv + vec2( 0.0, -r.y)) * 0.11;
  acc += sampleSnap(uv + vec2( d.x,  d.y)) * 0.08;
  acc += sampleSnap(uv + vec2(-d.x,  d.y)) * 0.08;
  acc += sampleSnap(uv + vec2( d.x, -d.y)) * 0.08;
  acc += sampleSnap(uv + vec2(-d.x, -d.y)) * 0.08;
  return acc;
}

void main() {
  // Position inside the horizontal strip around the beam (gl.scissor already clips outside).
  float fragY = (1.0 - v_uv.y) * u_canvasH;
  float signedY = (u_beamY - fragY) / max(1.0, u_stripHalf);
  float dist = abs(signedY);
  if (dist >= 1.0) discard;

  // Keep text distortion full-width across the first and last letters while feathering the outer glow softly.
  float warpEdgeX = smoothstep(0.0, 0.045, v_uv.x) * smoothstep(1.0, 0.955, v_uv.x);
  float edgeX = smoothstep(0.0, 0.11, v_uv.x) * smoothstep(1.0, 0.89, v_uv.x);

  float decay = mix(3.2, 2.1, clamp((u_strength - 0.45) / 1.1, 0.0, 1.0));
  float trail = pow(max(0.0, 1.0 - dist), decay);
  float core = exp(-dist * 14.0);

  vec3 glowColor = u_lab;
  float glowIntensity = 0.0;
  float glint = 0.0;
  float wA = 0.0;
  float wB = 0.0;
  float wC = 0.0;

  if (u_style < 0.5) {
    // 0: Beam — liquid-light caustics with lab-to-accent split.
    float w1 = sin(v_uv.x * 13.0 + u_time * 2.1 + dist * 3.5);
    float w2 = cos(v_uv.x * 21.0 - u_time * 1.45 - dist * 5.0);
    float w3 = sin(v_uv.x * 7.5 - u_time * 0.95 + w1 * 0.6);
    float caustic = 0.62 + 0.38 * (0.5 + 0.5 * (w1 * 0.5 + w2 * 0.3 + w3 * 0.2));
    float accentMix = smoothstep(0.02, 0.42, dist) * (0.35 + 0.25 * (0.5 + 0.5 * w2));
    vec3 tint = mix(u_lab, u_accent, accentMix);
    glowColor = mix(tint, vec3(1.0), 0.30 * core * (1.0 - 0.55 * u_light) * min(1.3, u_strength));
    glowIntensity = (trail * 0.44 * caustic + core * 0.52) * edgeX * u_strength;
  } else if (u_style < 1.5) {
    // 1: Liquid — flowing water-glass waves + iridescent caustic shimmer.
    wA = sin(v_uv.x * 14.5 + u_time * 3.1 + signedY * 4.2);
    wB = cos(v_uv.x * 23.0 - u_time * 2.35 - signedY * 5.4);
    wC = sin(v_uv.x * 8.5 - u_time * 1.55 + wA * 0.85);
    float crest = pow(max(0.0, 0.5 + 0.5 * (wA * 0.55 + wB * 0.45)), 2.2);
    vec3 cool = mix(u_accent, vec3(0.45, 0.88, 0.98), 0.42);
    vec3 warm = mix(u_lab, vec3(1.0, 0.72, 0.78), 0.24);
    float blend = clamp(0.5 + 0.5 * sin(v_uv.x * 5.0 - u_time * 1.2 + signedY * 3.2), 0.0, 1.0);
    glowColor = mix(warm, cool, blend * 0.72 + crest * 0.28);
    glowColor = mix(glowColor, vec3(1.0), (0.28 * core + 0.26 * crest * trail) * (1.0 - 0.5 * u_light));
    glowIntensity = (trail * (0.36 + 0.48 * crest) + core * 0.42) * edgeX * u_strength;
  } else {
    // 2: Prism — optical diffraction bands + travelling specular glint.
    float glintPos = fract(u_time * 0.52);
    glint = exp(-pow((v_uv.x - glintPos) * 7.2, 2.0));
    float glint2 = exp(-pow((v_uv.x - fract(glintPos + 0.5)) * 9.5, 2.0)) * 0.45;
    float bands = 0.5 + 0.5 * sin(v_uv.x * 40.0 - u_time * 3.0 + dist * 9.0);
    vec3 spectrum = mix(u_lab, u_accent, smoothstep(0.0, 0.55, dist));
    vec3 fringe = vec3(
      exp(-abs(dist - 0.06) * 18.0),
      exp(-abs(dist - 0.14) * 15.0),
      exp(-abs(dist - 0.24) * 12.0)
    );
    glowColor = mix(spectrum, mix(spectrum, fringe * 0.85 + 0.15, 0.45), 0.52);
    glowColor = mix(glowColor, vec3(1.0), clamp((glint + glint2) * 0.65 * (0.4 + 0.6 * core), 0.0, 0.85) * (1.0 - 0.45 * u_light));
    glowIntensity = (trail * (0.34 + 0.26 * bands + 0.52 * (glint + glint2)) + core * (0.48 + 0.42 * glint)) * edgeX * u_strength;
  }

  // Real-text optical shader mode: 1:1 identity UV mapping against the stationary snapshot.
  if (u_hasSnap > 0.5 && u_snapMix > 0.001) {
    vec2 baseUv = vec2(v_uv.x, 1.0 - v_uv.y);

    // Distortion decays to 0 before the alpha mask finishes feathering so edges blend invisibly.
    float warpEnv = pow(smoothstep(1.0, 0.12, dist), 1.35) * warpEdgeX;
    float replaceMask = smoothstep(1.0, 0.22, dist) * warpEdgeX * u_snapMix;

    vec4 tx;
    if (u_style < 0.5) {
      // 0: Beam — cylindrical glass-rod refraction (vertical swell at core + soft shoulder blur).
      float refractY = -signedY * exp(-dist * dist * 4.2) * 4.0 * u_strength * warpEnv * u_texel.y;
      float blurR = (1.1 + 2.4 * smoothstep(0.0, 0.48, dist)) * u_strength * warpEnv;
      tx = sampleBlur(baseUv + vec2(0.0, refractY), blurR);
    } else if (u_style < 1.5) {
      // 1: Liquid — organic 2D water-glass refraction + frosted bokeh blur + subtle glass dispersion.
      vec2 disp = vec2(
        wA * 3.8 + wC * 2.1,
        wB * 3.4 - wA * 1.6
      ) * u_strength * warpEnv * u_texel;
      float blurR = (1.6 + 1.45 * (0.5 + 0.5 * wA)) * u_strength * warpEnv;
      vec2 rimChroma = vec2(1.15, 0.35) * u_strength * warpEnv * u_texel;
      vec2 warped = baseUv + disp;
      vec4 r = sampleBlur(warped - rimChroma, blurR);
      vec4 g = sampleBlur(warped, blurR);
      vec4 b = sampleBlur(warped + rimChroma, blurR);
      tx = vec4(r.r, g.g, b.b, max(r.a, max(g.a, b.a)));
    } else {
      // 2: Prism — true RGB chromatic aberration split across the letters + glint boost.
      float split = (2.8 + 3.2 * glint) * u_strength * warpEnv;
      vec2 chromaOff = vec2(split, split * 0.28) * u_texel;
      float blurR = (0.85 + 1.35 * glint) * u_strength * warpEnv;
      vec4 r = sampleBlur(baseUv - chromaOff, blurR);
      vec4 g = sampleBlur(baseUv, blurR * 0.75);
      vec4 b = sampleBlur(baseUv + chromaOff, blurR);
      tx = vec4(r.r, g.g, b.b, max(r.a, max(g.a, b.a)));
    }

    if (u_translucent > 0.5) {
      // Translucent window: tx holds premultiplied RGBA glyphs on transparent vibrancy.
      // Composite warped glyphs + luminous glow while #editor masks out the sharp text behind it.
      vec3 textRgb = tx.rgb * replaceMask;
      float textA = tx.a * replaceMask;
      float glowA = clamp(glowIntensity * (u_light > 0.5 ? 0.42 : 0.68), 0.0, 0.88) * u_snapMix;
      vec3 outRgb = u_light > 0.5
        ? mix(textRgb, glowColor * textA, clamp(glowIntensity * 0.4, 0.0, 0.5)) + glowColor * glowA * (1.0 - textA)
        : textRgb + glowColor * glowA;
      float outA = clamp(textA + glowA * (1.0 - textA), 0.0, 1.0);
      gl_FragColor = vec4(clamp(outRgb, 0.0, 1.0), outA);
      return;
    }

    vec3 lit;
    if (u_light > 0.5) {
      // Light mode: tint refracted ink/paper gently instead of washing out to white.
      float tintMix = clamp(glowIntensity * 0.36, 0.0, 0.44);
      lit = mix(tx.rgb, glowColor, tintMix) + vec3(0.08 * glint * core * u_strength);
    } else {
      // Dark mode: additive optical glow lifts the refracted text cleanly.
      lit = tx.rgb + glowColor * glowIntensity * 0.68;
    }

    gl_FragColor = vec4(clamp(lit, 0.0, 1.0) * replaceMask, replaceMask);
    return;
  }

  // Fallback overlay mode (before snapshot arrives, mid-scan scroll, or live reveal pass).
  float alpha = clamp(glowIntensity * (u_light > 0.5 ? 0.55 : 0.74), 0.0, 0.92);
  gl_FragColor = vec4(glowColor * alpha, alpha);
}
`;

function parseRgbVar(name: string, fallback: RGB): RGB {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const [r, g, b, ...rest] = raw.split(',').map((part) => Number(part.trim()));

  if (r !== undefined && g !== undefined && b !== undefined && rest.length === 0 && [r, g, b].every(Number.isFinite)) {
    return [r / 255, g / 255, b / 255];
  }

  return fallback;
}

function compile(gl: WebGLRenderingContext, type: GLenum, source: string): WebGLShader | null {
  const shader = gl.createShader(type);

  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);

    return null;
  }

  return shader;
}

const SNAP_FADE_MS = 120;
export const SCAN_EDGE_MARGIN = 24;

/**
 * Drives the stationary WebGL shader on `canvas` aligned 1:1 with the editor page, clipping each
 * frame with `gl.scissor` to the narrow band around `scan`. Samples a Retina page snapshot when
 * available to directly refract, blur, and chromatically split the real DOM text (in both opaque
 * and translucent windows).
 */
export function createScanShader(
  canvasArg: HTMLElement | null | undefined,
  { scan: scanArg, page: pageArg, editorEl }: { scan?: HTMLElement | null; page?: HTMLElement | null; editorEl?: HTMLElement | null } = {},
): ScanShader {
  if (!(canvasArg instanceof HTMLCanvasElement) || !scanArg || !pageArg) {
    return { start() {}, stop() {}, setStrength() {}, setStyle() {}, setSnapshot() {}, clearSnapshot() {}, setCapturing() {} };
  }

  const canvas = canvasArg;
  const scan = scanArg;
  const page = pageArg;

  let gl: WebGLRenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let uniforms: Uniforms | null = null;
  let dummyTex: WebGLTexture | null = null;
  let snapTex: WebGLTexture | null = null;
  let snapRect: ScanRect | null = null;
  let snapLoadedAt = 0;
  let raf = 0;
  let startedAt = 0;
  let labRgb: RGB = [200 / 255, 16 / 255, 66 / 255];
  let accentRgb: RGB = [129 / 255, 124 / 255, 212 / 255];
  let isLight = 0;
  let isTranslucent = 0;
  let strengthLevel: ScanStrength = 'usual';
  let strength = SCAN_STRENGTH_SCALE.usual;
  let stripHalf = SCAN_STRIP_HALF.usual;
  let styleIndex = 0;
  let active = false;

  function makeTexture(gl: WebGLRenderingContext, width: number, height: number, bytes: Uint8Array): WebGLTexture | null {
    const tex = gl.createTexture();

    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);

    return tex;
  }

  function init(): boolean {
    if (program) return true;
    const context = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true });
    gl = context;

    if (!context) return false;
    const vs = compile(context, context.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(context, context.FRAGMENT_SHADER, FRAGMENT_SHADER);

    if (!vs || !fs) return false;
    const made = context.createProgram();
    program = made;
    context.attachShader(made, vs);
    context.attachShader(made, fs);
    context.linkProgram(made);
    context.deleteShader(vs);
    context.deleteShader(fs);

    if (!context.getProgramParameter(made, context.LINK_STATUS)) {
      context.deleteProgram(made);
      program = null;

      return false;
    }

    const linked = made;
    const g = context;
    const buffer = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, buffer);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
    const loc = g.getAttribLocation(linked, 'a_pos');
    g.enableVertexAttribArray(loc);
    g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
    dummyTex = makeTexture(g, 1, 1, new Uint8Array([0, 0, 0, 0]));
    const at = (name: string): WebGLUniformLocation | null => g.getUniformLocation(linked, name);
    uniforms = {
      time: at('u_time'),
      lab: at('u_lab'),
      accent: at('u_accent'),
      light: at('u_light'),
      translucent: at('u_translucent'),
      strength: at('u_strength'),
      style: at('u_style'),
      beamY: at('u_beamY'),
      stripHalf: at('u_stripHalf'),
      canvasH: at('u_canvasH'),
      snap: at('u_snap'),
      hasSnap: at('u_hasSnap'),
      snapMix: at('u_snapMix'),
      texel: at('u_texel'),
    };

    return true;
  }

  /** Positions the stationary canvas inside `#page` to cover `rect` (in viewport CSS px). */
  function placeCanvas(rect: ScanRect): void {
    const pageRect = page.getBoundingClientRect();
    canvas.style.left = `${rect.x - pageRect.left}px`;
    canvas.style.top = `${rect.y - pageRect.top}px`;
    canvas.style.width = `${rect.w}px`;
    canvas.style.height = `${rect.h}px`;
  }

  function placeFallback(): void {
    const pageRect = page.getBoundingClientRect();
    const x = Math.max(0, Math.floor(pageRect.left - SCAN_EDGE_MARGIN));
    const right = Math.min(window.innerWidth, Math.ceil(pageRect.right + SCAN_EDGE_MARGIN));
    placeCanvas({ x, y: 0, w: Math.max(2, right - x), h: Math.max(2, window.innerHeight) });
  }

  function clearEditorMask(): void {
    if (!editorEl) return;
    editorEl.classList.remove('is-scan-masked');
    editorEl.style.removeProperty('--scan-mask-y');
    editorEl.style.removeProperty('--scan-mask-inner');
    editorEl.style.removeProperty('--scan-mask-outer');
  }

  function resize(): number {
    if (!gl) return 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    gl.viewport(0, 0, width, height);

    return dpr;
  }

  function draw(now: number): void {
    raf = 0;

    if (!gl || !program || !uniforms || !active) return;
    const dpr = resize();
    const canvasRect = canvas.getBoundingClientRect();
    const canvasH = canvasRect.height;

    if (canvasH < 2 || canvasRect.width < 2) {
      raf = requestAnimationFrame(draw);

      return;
    }

    const beamCenterY = scan.getBoundingClientRect().top + 0.75;
    const beamLocalY = beamCenterY - canvasRect.top;
    const activeRect = snapTex ? snapRect : null;
    const activeSnap = Boolean(activeRect);

    // In translucent windows, punch out the horizontal beam band from #editor so sharp text
    // never ghosts underneath the distorted transparent-RGBA letters on live vibrancy.
    if (isTranslucent && activeSnap && editorEl) {
      const editorTop = editorEl.getBoundingClientRect().top;
      editorEl.style.setProperty('--scan-mask-y', `${(beamCenterY - editorTop).toFixed(1)}px`);
      editorEl.style.setProperty('--scan-mask-inner', `${(stripHalf * 0.22).toFixed(1)}px`);
      editorEl.style.setProperty('--scan-mask-outer', `${stripHalf.toFixed(1)}px`);
      editorEl.classList.add('is-scan-masked');
    } else if (editorEl?.classList.contains('is-scan-masked')) {
      clearEditorMask();
    }

    // Fast tile-clear across canvas, then gl.scissor strictly to the strip around the beam.
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const band = scissorBand(beamLocalY, stripHalf, canvasH, dpr);

    if (band.height > 0) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, band.y, canvas.width, band.height);
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, activeSnap ? snapTex : dummyTex);
      gl.uniform1i(uniforms.snap, 0);
      gl.uniform1f(uniforms.hasSnap, activeSnap ? 1 : 0);
      const mixAmt = activeSnap ? Math.min(1, Math.max(0.01, (now - snapLoadedAt) / SNAP_FADE_MS)) : 0;
      gl.uniform1f(uniforms.snapMix, mixAmt);
      gl.uniform2f(uniforms.texel, activeRect ? 1 / activeRect.w : 0, activeRect ? 1 / activeRect.h : 0);
      gl.uniform1f(uniforms.beamY, beamLocalY);
      gl.uniform1f(uniforms.stripHalf, stripHalf);
      gl.uniform1f(uniforms.canvasH, canvasH);
      gl.uniform1f(uniforms.time, (now - startedAt) / 1000);
      gl.uniform3fv(uniforms.lab, labRgb);
      gl.uniform3fv(uniforms.accent, accentRgb);
      gl.uniform1f(uniforms.light, isLight);
      gl.uniform1f(uniforms.translucent, isTranslucent);
      gl.uniform1f(uniforms.strength, strength);
      gl.uniform1f(uniforms.style, styleIndex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.SCISSOR_TEST);
    }

    raf = requestAnimationFrame(draw);
  }

  function clearSnapshot(): void {
    if (snapTex && gl) gl.deleteTexture(snapTex);
    snapTex = null;
    snapRect = null;
    snapLoadedAt = 0;
    clearEditorMask();
    canvas.classList.remove('has-snapshot');
    scan.classList.remove('has-snapshot');

    if (active) placeFallback();
  }

  function setSnapshot(snapshot: ScanSnapshot | null | undefined, { immediate = false }: { immediate?: boolean } = {}): void {
    if (!snapshot?.bytes || !snapshot.width || !snapshot.height || !snapshot.rect) {
      clearSnapshot();

      return;
    }

    if (!init() || !gl) return;

    if (snapTex) gl.deleteTexture(snapTex);
    snapTex = makeTexture(gl, snapshot.width, snapshot.height, snapshot.bytes);

    if (!snapTex) {
      clearSnapshot();

      return;
    }

    const rect = snapshot.rect;
    snapRect = rect;
    isTranslucent = document.documentElement.classList.contains('is-translucent') ? 1 : 0;
    snapLoadedAt = immediate ? performance.now() - SNAP_FADE_MS : performance.now();
    placeCanvas(rect);
    canvas.classList.add('has-snapshot');
    scan.classList.add('has-snapshot');
  }

  function setCapturing(on: boolean): void {
    canvas.classList.toggle('is-capturing', on);
  }

  function start(): void {
    stop();

    if (!init()) return;
    active = true;
    labRgb = parseRgbVar('--lab-rgb', labRgb);
    accentRgb = parseRgbVar('--accent-rgb', accentRgb);
    isLight = document.documentElement.style.colorScheme === 'light' ? 1 : 0;
    isTranslucent = document.documentElement.classList.contains('is-translucent') ? 1 : 0;
    startedAt = performance.now();
    placeFallback();
    canvas.classList.add('is-on');
    raf = requestAnimationFrame(draw);
  }

  function stop(): void {
    active = false;

    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }

    clearSnapshot();
    canvas.classList.remove('is-on', 'is-capturing');

    if (gl) {
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  function setStrength(level: ScanStrength): void {
    strengthLevel = scanStrengthFrom(level);
    strength = SCAN_STRENGTH_SCALE[strengthLevel];
    stripHalf = SCAN_STRIP_HALF[strengthLevel];
  }

  function setStyle(style: ScanStyle): void {
    styleIndex = SCAN_STYLE_INDEX[scanStyleFrom(style)];
  }

  return { start, stop, setStrength, setStyle, setSnapshot, clearSnapshot, setCapturing };
}
