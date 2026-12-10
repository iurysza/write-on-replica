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

export const SCAN_STYLES = ['beam', 'aurora', 'prism'];
const SCAN_STYLE_INDEX = { beam: 0, aurora: 1, prism: 2 };

/** A scan shader style the app knows, from a saved value (AppSettings.ScanStyle agrees). */
export function scanStyleFrom(raw) {
  return typeof raw === 'string' && SCAN_STYLES.includes(raw) ? raw : 'beam';
}

/**
 * Duration (ms) for the brisk final reveal pass top-to-bottom across `totalHeight` px.
 * Fast enough to feel decisive while letting the eye follow the beam painting each word.
 */
export function revealDuration(totalHeight) {
  return Math.min(680, Math.max(380, Math.round((Math.max(1, totalHeight) / 900) * 1000)));
}

/**
 * Delay (ms) at which the reveal beam crosses a span at `spanTop` within `[top, bottom]`.
 */
export function revealDelay(spanTop, top, bottom, duration) {
  const span = Math.max(1, bottom - top);
  const progress = Math.max(0, Math.min(1, (spanTop - top) / span));
  return Math.round(progress * duration);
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

// Three theme-aware scan beam shaders grounded in --lab-rgb and --accent-rgb, all fading
// smoothly at both horizontal edges:
//   0 = Beam   (liquid-light caustics + crisp glowing core)
//   1 = Aurora (undulating multi-band silk ribbon with soft iridescence)
//   2 = Prism  (high-precision optical diffraction bands + travelling specular glint)
const FRAGMENT_SHADER = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform vec3 u_lab;
uniform vec3 u_accent;
uniform float u_light;
uniform float u_strength;
uniform float u_style;

void main() {
  // Smooth horizontal fade at both edges so the beam never has hard square ends.
  float edgeX = smoothstep(0.0, 0.14, v_uv.x) * smoothstep(1.0, 0.86, v_uv.x);

  // Symmetric distance from the 1.5px beam core (v_uv.y == 0.5) so reversing up/down stays seamless.
  float dist = abs(v_uv.y - 0.5) * 2.0;
  float decay = mix(3.4, 2.2, clamp((u_strength - 0.45) / 1.1, 0.0, 1.0));
  float trail = pow(max(0.0, 1.0 - dist), decay);
  float core = exp(-dist * 14.0);

  vec3 color = u_lab;
  float intensity = 0.0;

  if (u_style < 0.5) {
    // 0: Beam — flowing liquid-light caustics with subtle lab-to-accent split.
    float w1 = sin(v_uv.x * 13.0 + u_time * 2.1 + dist * 3.5);
    float w2 = cos(v_uv.x * 21.0 - u_time * 1.45 - dist * 5.0);
    float w3 = sin(v_uv.x * 7.5 - u_time * 0.95 + w1 * 0.6);
    float caustic = 0.62 + 0.38 * (0.5 + 0.5 * (w1 * 0.5 + w2 * 0.3 + w3 * 0.2));
    float accentMix = smoothstep(0.02, 0.42, dist) * (0.35 + 0.25 * (0.5 + 0.5 * w2));
    vec3 tint = mix(u_lab, u_accent, accentMix);
    color = mix(tint, vec3(1.0), 0.32 * core * (1.0 - 0.55 * u_light) * min(1.3, u_strength));
    intensity = (trail * 0.46 * caustic + core * 0.54) * edgeX * u_strength;
  } else if (u_style < 1.5) {
    // 1: Aurora — undulating silk ribbons drifting horizontally with soft iridescence.
    float waveA = 0.14 * sin(v_uv.x * 5.5 + u_time * 1.35) + 0.07 * cos(v_uv.x * 11.0 - u_time * 0.9);
    float waveB = 0.11 * cos(v_uv.x * 8.0 - u_time * 1.65) + 0.05 * sin(v_uv.x * 16.0 + u_time * 1.1);
    float ribbonA = exp(-abs(dist - (0.20 + waveA)) * 8.5);
    float ribbonB = exp(-abs(dist - (0.42 + waveB)) * 6.5);
    float veil = pow(max(0.0, 1.0 - dist), 1.8) * (0.45 + 0.55 * ribbonA + 0.40 * ribbonB);
    vec3 cool = mix(u_accent, vec3(0.55, 0.88, 0.96), 0.35);
    vec3 warm = mix(u_lab, vec3(1.0, 0.78, 0.66), 0.22);
    float blend = clamp(0.5 + 0.5 * sin(v_uv.x * 4.0 - u_time * 0.85 + dist * 4.0), 0.0, 1.0);
    color = mix(warm, cool, blend * 0.75 + ribbonB * 0.25);
    color = mix(color, vec3(1.0), 0.28 * core * (1.0 - 0.5 * u_light));
    intensity = (veil * 0.62 + core * 0.42) * edgeX * u_strength;
  } else {
    // 2: Prism — optical diffraction bands + a crisp travelling specular glint across the text.
    float glintPos = fract(u_time * 0.52);
    float glint = exp(-pow((v_uv.x - glintPos) * 7.5, 2.0));
    float glint2 = exp(-pow((v_uv.x - fract(glintPos + 0.5)) * 10.0, 2.0)) * 0.45;
    float bands = 0.5 + 0.5 * sin(v_uv.x * 42.0 - u_time * 3.0 + dist * 10.0);
    float chromatic = smoothstep(0.0, 0.55, dist);
    vec3 spectrum = mix(u_lab, u_accent, chromatic);
    vec3 fringe = vec3(
      exp(-abs(dist - 0.06) * 20.0),
      exp(-abs(dist - 0.14) * 16.0),
      exp(-abs(dist - 0.24) * 13.0)
    );
    color = mix(spectrum, mix(spectrum, fringe * 0.85 + 0.15, 0.45), 0.55);
    color = mix(color, vec3(1.0), clamp((glint + glint2) * 0.65 * (0.4 + 0.6 * core), 0.0, 0.85) * (1.0 - 0.45 * u_light));
    float body = trail * (0.36 + 0.28 * bands + 0.55 * (glint + glint2)) + core * (0.50 + 0.45 * glint);
    intensity = body * edgeX * u_strength;
  }

  float alpha = clamp(intensity * (u_light > 0.5 ? 0.55 : 0.74), 0.0, 0.92);
  gl_FragColor = vec4(color * alpha, alpha);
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
  if (!canvas) return { start() {}, stop() {}, setStrength() {}, setStyle() {} };

  let gl = null;
  let program = null;
  let uniforms = null;
  let raf = 0;
  let startedAt = 0;
  let labRgb = [200 / 255, 16 / 255, 66 / 255];
  let accentRgb = [129 / 255, 124 / 255, 212 / 255];
  let isLight = 0;
  let strength = SCAN_STRENGTH_SCALE.usual;
  let styleIndex = 0;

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
      style: gl.getUniformLocation(program, 'u_style'),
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
    gl.uniform1f(uniforms.style, styleIndex);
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

  function setStyle(style) {
    styleIndex = SCAN_STYLE_INDEX[scanStyleFrom(style)];
  }

  return { start, stop, setStrength, setStyle };
}
