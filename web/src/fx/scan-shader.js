// WebGL fragment shader for the Lab scan beam's luminous trail, plus height-proportional
// sweep timing so single-paragraph scopes glide calmly instead of strobing.

export const SCAN_SPEEDS = ['slow', 'usual', 'fast'];
export const SCAN_SPEED_CONFIG = {
  slow: { pxPerSec: 160, minMs: 1850, maxMs: 6500 },
  usual: { pxPerSec: 260, minMs: 1250, maxMs: 4500 },
  fast: { pxPerSec: 400, minMs: 850, maxMs: 3000 },
};

/** A scan speed preset the app knows, from a saved value (AppSettings.ScanSpeed agrees). */
export function scanSpeedFrom(raw) {
  return typeof raw === 'string' && SCAN_SPEEDS.includes(raw) ? raw : 'usual';
}

export const SCAN_STRENGTHS = ['subtle', 'usual', 'vivid'];
export const SCAN_STRENGTH_SCALE = { subtle: 0.45, usual: 1.0, vivid: 1.55 };

/** A scan glow preset the app knows, from a saved value (AppSettings.ScanStrength agrees). */
export function scanStrengthFrom(raw) {
  return typeof raw === 'string' && SCAN_STRENGTHS.includes(raw) ? raw : 'usual';
}

/**
 * Builds height-proportional WAAPI keyframes and duration for sweeping `#scan` over `boxes`.
 * Small scopes (e.g. a single paragraph) stay calm via `minMs`, while taller scopes maintain
 * a steady vertical speed up to `maxMs`.
 */
export function sweepPlan(boxes, origin = 0, speed = 'usual') {
  if (!boxes?.length) return null;
  const { pxPerSec, minMs, maxMs } = SCAN_SPEED_CONFIG[scanSpeedFrom(speed)];
  const heights = boxes.map((box) => Math.max(1, box.bottom - box.top));
  const totalHeight = heights.reduce((sum, height) => sum + height, 0);
  const duration = Math.min(maxMs, Math.max(minMs, Math.round((totalHeight / pxPerSec) * 1000)));
  const frames = [];
  let covered = 0;
  for (let i = 0; i < boxes.length; i += 1) {
    const startOffset = covered / totalHeight;
    covered += heights[i];
    const endOffset = covered / totalHeight;
    frames.push(
      { offset: startOffset, transform: `translateY(${boxes[i].top - origin}px)` },
      { offset: endOffset, transform: `translateY(${boxes[i].bottom - origin}px)` },
    );
  }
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

// Soft liquid-light caustics + subtle leading-edge chromatic dispersion grounded in the
// theme's --lab-rgb and --accent-rgb palette. v_uv.y = 0 is the leading edge (bottom of
// canvas, right on the 1.5px beam); v_uv.y = 1 fades smoothly upward into the trail.
const FRAGMENT_SHADER = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform vec3 u_lab;
uniform vec3 u_accent;
uniform float u_light;
uniform float u_strength;

void main() {
  // Smooth horizontal taper so the beam never clips abruptly at column edges.
  float edgeX = smoothstep(0.0, 0.12, v_uv.x) * smoothstep(1.0, 0.88, v_uv.x);

  // Leading edge at v_uv.y == 0 (bottom), trailing off smoothly toward v_uv.y == 1 (top).
  float dist = v_uv.y;
  float trail = pow(max(0.0, 1.0 - dist), mix(3.4, 2.2, clamp((u_strength - 0.45) / 1.1, 0.0, 1.0)));
  float core = exp(-dist * 14.0);

  // Two-octave flowing light caustics along the beam.
  float w1 = sin(v_uv.x * 13.0 + u_time * 2.1 + dist * 3.5);
  float w2 = cos(v_uv.x * 21.0 - u_time * 1.45 - dist * 5.0);
  float w3 = sin(v_uv.x * 7.5 - u_time * 0.95 + w1 * 0.6);
  float caustic = 0.62 + 0.38 * (0.5 + 0.5 * (w1 * 0.5 + w2 * 0.3 + w3 * 0.2));

  // Subtle prism split between --lab and --accent right behind the leading edge.
  float accentMix = smoothstep(0.02, 0.42, dist) * (0.35 + 0.25 * (0.5 + 0.5 * w2));
  vec3 tint = mix(u_lab, u_accent, accentMix);

  // Subtle crisp specular highlight along the 1.5px leading edge.
  vec3 hot = mix(tint, vec3(1.0), 0.32 * core * (1.0 - 0.55 * u_light) * min(1.3, u_strength));

  float intensity = (trail * 0.46 * caustic + core * 0.54) * edgeX * u_strength;
  float alpha = clamp(intensity * (u_light > 0.5 ? 0.55 : 0.72), 0.0, 0.92);
  gl_FragColor = vec4(hot * alpha, alpha);
}
`;

function parseRgbVar(name, fallback) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const parts = raw.split(',').map((part) => Number(part.trim()));
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
  }
  return fallback;
}

function compile(gl, type, source) {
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

/**
 * Drives the optional WebGL shader trail on `canvas`. Falls back silently if WebGL is
 * unavailable so the CSS optical lens and beam always work on their own.
 */
export function createScanShader(canvas) {
  if (!canvas) return { start() {}, stop() {}, setStrength() {} };

  let gl = null;
  let program = null;
  let uniforms = null;
  let raf = 0;
  let startedAt = 0;
  let labRgb = [200 / 255, 16 / 255, 66 / 255];
  let accentRgb = [129 / 255, 124 / 255, 212 / 255];
  let isLight = 0;
  let strength = SCAN_STRENGTH_SCALE.usual;

  function init() {
    if (program) return true;
    gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true });
    if (!gl) return false;
    const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return false;
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      program = null;
      return false;
    }
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    uniforms = {
      time: gl.getUniformLocation(program, 'u_time'),
      lab: gl.getUniformLocation(program, 'u_lab'),
      accent: gl.getUniformLocation(program, 'u_accent'),
      light: gl.getUniformLocation(program, 'u_light'),
      strength: gl.getUniformLocation(program, 'u_strength'),
    };
    return true;
  }

  function resize() {
    if (!gl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
  }

  function draw(now) {
    raf = 0;
    if (!gl || !program) return;
    resize();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniform1f(uniforms.time, (now - startedAt) / 1000);
    gl.uniform3fv(uniforms.lab, labRgb);
    gl.uniform3fv(uniforms.accent, accentRgb);
    gl.uniform1f(uniforms.light, isLight);
    gl.uniform1f(uniforms.strength, strength);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    raf = requestAnimationFrame(draw);
  }

  function start() {
    stop();
    if (!init()) return;
    labRgb = parseRgbVar('--lab-rgb', labRgb);
    accentRgb = parseRgbVar('--accent-rgb', accentRgb);
    isLight = document.documentElement.style.colorScheme === 'light' ? 1 : 0;
    startedAt = performance.now();
    raf = requestAnimationFrame(draw);
  }

  function stop() {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    if (gl) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  function setStrength(level) {
    strength = SCAN_STRENGTH_SCALE[scanStrengthFrom(level)];
  }

  return { start, stop, setStrength };
}
