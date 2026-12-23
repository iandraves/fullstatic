// How the slabs look: metal edges, and on top a screen that shows static until it is tuned in.
import { KEY, MARGIN, ROUND, SCREEN, SLAB } from "./shapes.js";

/** A number as GLSL wants it: always with a point. */
const f = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

const common = `#version 300 es
precision highp float;
uniform vec3 uSlab[4], uEye, uBase;
uniform float uDim;
const vec3 LAMP = vec3(-0.42, 0.80, 0.43);

float soft(float a, float s) { return 0.5 + 0.5 * a / sqrt(s * s + a * a); }

// How much of a point a box covers, whose edges are blurred by s.
float cover(vec2 p, vec2 box, float s) {
  return (soft(p.x + box.x / 2.0, s) - soft(p.x - box.x / 2.0, s)) * (soft(p.y + box.y / 2.0, s) - soft(p.y - box.y / 2.0, s));
}

// How much of the lamp (x) and of the room (y) the slabs above leave for a point.
vec2 light(vec3 p) {
  const vec2 box = vec2(${f(SLAB.w)}, ${f(SLAB.d)});
  float key = 1.0, sky = 1.0;
  for (int i = 0; i < 4; i++) {
    float gap = uSlab[i].y - ${f(SLAB.h / 2)} - p.y;
    if (gap <= 0.003) continue;
    key *= 1.0 - 0.92 * cover(p.xz + LAMP.xz / LAMP.y * gap - uSlab[i].xz, box, 0.03 + gap * 0.22);
    sky *= 1.0 - 0.8 * cover(p.xz - uSlab[i].xz, box, 0.1 + gap * 0.7);
  }
  return vec2(key, sky);
}

vec3 metal(vec3 p, vec3 n) {
  vec2 s = light(p);
  vec3 v = normalize(uEye - p), r = reflect(-v, n);
  vec3 c = uBase * (max(dot(n, LAMP), 0.0) * s.x * 2.1 + (0.35 + 0.65 * max(n.y, 0.0)) * s.y * 0.75 + 0.16);
  float lamp = pow(max(dot(r, normalize(vec3(-0.62, 0.62, -0.48))), 0.0), 14.0) * s.x;
  float side = smoothstep(0.0, 0.5, r.x) * smoothstep(0.75, 0.1, abs(r.y - 0.1));
  float edge = 0.05 + 0.6 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
  return c + vec3(0.9, 0.92, 1.0) * (lamp * (0.1 + edge) + side * edge * 0.2);
}

vec3 finish(vec3 c) { return pow(clamp(c * uDim, 0.0, 1.0), vec3(1.0 / 2.2)); }
`;

/** Every program: its vertex shader and its fragment shader. */
export const SHADERS = {
  slab: [
    `${common}
uniform mat4 uVP;
uniform vec3 uAt;
in vec3 aPos, aNor;
out vec3 p, n;

void main() {
  p = aPos + uAt;
  n = aNor;
  gl_Position = uVP * vec4(p, 1.0);
}`,
    `${common}
in vec3 p, n;
out vec4 o;

void main() {
  o = vec4(finish(metal(p, normalize(n))), 1.0);
}`,
  ],

  key: [
    `${common}
uniform mat4 uVP;
uniform vec3 uAt;
in vec3 aPos, aNor;
out vec3 p, n;
out vec2 uv;

void main() {
  uv = aPos.xz / vec2(${f(KEY.w)}, ${f(KEY.d)}) + 0.5;
  p = aPos + uAt;
  n = aNor;
  gl_Position = uVP * vec4(p, 1.0);
}`,
    `${common}
uniform sampler2D uTex;
uniform vec3 uAt;
uniform vec2 uGrid;
uniform float uPress;
in vec3 p, n;
in vec2 uv;
out vec4 o;

void main() {
  // Once it is down, it breaks up into the grains of the static that it lies in, from its middle outward.
  if (uPress > 0.0) {
    vec2 c = floor(((p.xz - uAt.xz) / vec2(${f(SCREEN.w)}, ${f(SCREEN.d)}) + 0.5) * uGrid);
    float own = fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453);
    if (own * 0.62 + 0.3 * length(uv - 0.5) < uPress * 1.9 - 0.12) discard;
  }
  vec3 m = normalize(n), v = normalize(uEye - p);
  // White plastic: the top is the brightest, and each side has a shade of its own.
  float lit = 0.1 + 0.84 * smoothstep(0.0, 1.0, m.y) + 0.26 * max(dot(vec3(m.x, 0.0, m.z), LAMP), 0.0);
  float gloss = 0.35 * pow(1.0 - max(dot(m, v), 0.0), 5.0);
  vec3 c = vec3(0.97, 0.975, 1.0) * (lit + gloss);
  o = vec4(finish(c * mix(vec3(1.0), texture(uTex, uv).rgb, step(0.99, m.y))), 1.0);
}`,
  ],

  screen: [
    `${common}
uniform mat4 uVP;
uniform vec3 uAt;
in vec3 aPos, aNor;
out vec3 p;
out vec2 uv;

void main() {
  uv = aPos.xz + 0.5;
  p = uAt + vec3(aPos.x * ${f(SCREEN.w)}, ${f(SLAB.h / 2 + 0.002)}, aPos.z * ${f(SCREEN.d)});
  gl_Position = uVP * vec4(p, 1.0);
}`,
    `${common}
uniform sampler2D uTex;
uniform vec3 uAt;
uniform float uTime, uTune, uSeed, uCall, uRise, uPress;
uniform vec2 uGrid;
in vec3 p;
in vec2 uv;
out vec4 o;

float hash(vec3 q) {
  q = fract(q * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}

// Grains are a little wider than high.
float grain(vec2 c, float t) { return mix(hash(vec3(c, t)), hash(vec3(c.x - 1.0, c.y, t)), 0.28); }

// Snow, as an analog TV shows it: every grain changes in its own time, so that the whole never flashes.
float snow(vec2 c) {
  float s = uSeed * 61.0, k = uTime * 11.0 + hash(vec3(c, s)), now = floor(k);
  return mix(grain(c, now + s), grain(c, now + 1.0 + s), smoothstep(0.0, 0.45, fract(k)));
}

float wave(float y) {
  float i = floor(y), t = fract(y);
  return mix(hash(vec3(i, uSeed, 5.0)), hash(vec3(i + 1.0, uSeed, 5.0)), t * t * (3.0 - 2.0 * t)) - 0.5;
}

// Tuning in: lines slide into place, grains turn into the picture one by one, and then the picture becomes sharp.
vec3 tuning() {
  vec2 cell = floor(uv * uGrid);
  float band = 0.5 + 0.5 * sin((uv.y * 1.35 - uTime * 0.07 + uSeed * 0.3) * 6.2832);
  float line = 0.88 + 0.24 * hash(vec3(cell.y, uSeed, 9.0));
  float bright = (0.004 + 1.05 * pow(snow(cell), 2.9)) * (0.74 + 0.34 * band) * line;
  // Rings go out from Deploy.
  float far = length((p.xz - uAt.xz) * vec2(0.85, 1.0));
  bright *= 1.0 + uCall * (1.5 * pow(0.5 + 0.5 * sin(far * 9.0 - uTime * 2.6), 5.0) - 0.3) * smoothstep(1.6, 0.5, far);
  // Deploy was pressed: a front of light runs from its edges outward, and the static behind it is stirred up for a moment.
  if (uPress > 0.0) {
    float edge = length(max(abs(p.xz - uAt.xz) - vec2(${f(KEY.w / 2)}, ${f(KEY.d / 2)}), 0.0)), front = uPress * 2.3 - 0.1;
    float ring = exp(-pow((edge - front) / (0.05 + 0.12 * uPress), 2.0)), wake = smoothstep(front, front - 0.7, edge) * smoothstep(front - 1.5, front - 0.3, edge);
    bright += exp(-1.5 * uPress) * (ring * (0.25 + 0.9 * snow(cell)) + wake * 0.5 * pow(snow(cell), 1.6));
  }

  float off = pow(1.0 - uTune, 4.0);
  float slip = (wave(uv.y * 9.0 + uTime * 3.0) * 0.5 + wave(uv.y * 46.0 - uTime * 9.0) * 0.16) * off;
  vec2 at = vec2((cell.x + 0.5) / uGrid.x + slip, (cell.y + 0.5) / uGrid.y);
  vec3 rough = textureLod(uTex, at, 2.0).rgb, fine = texture(uTex, uv).rgb;

  float own = hash(vec3(cell.yx, uSeed + 2.0));
  float shown = smoothstep(own * 0.8, own * 0.8 + 0.12, uTune * 1.12 - 0.06) * step(0.0, at.x) * step(at.x, 1.0);
  return mix(vec3(0.98, 0.99, 1.02) * bright, mix(rough, fine, smoothstep(0.74, 1.0, uTune)), shown);
}

void main() {
  float shade = mix(0.42, 1.0, light(p).y);
  vec3 c = uTune < 1.0 ? tuning() : texture(uTex, uv).rgb;
  // Deploy stands in a hole of its own, and throws a shadow.
  float up = uCall * smoothstep(0.0, ${f(KEY.h * 0.4)}, uRise);
  if (up > 0.0) {
    const vec2 key = vec2(${f(KEY.w)}, ${f(KEY.d)});
    vec2 q = p.xz - uAt.xz;
    shade *= 1.0 - 0.85 * up * cover(q + LAMP.xz / LAMP.y * uRise * 0.5, key, 0.015 + uRise * 0.35);
    vec2 g = abs(q) - key / 2.0 - 0.045 + 0.1;
    c *= 1.0 - up * smoothstep(0.006, -0.006, length(max(g, 0.0)) - 0.1);
  }

  // A thin frame, and round corners
  vec2 e = abs(uv - 0.5) * vec2(${f(SCREEN.w)}, ${f(SCREEN.d)}) - vec2(${f(SCREEN.w / 2)}, ${f(SCREEN.d / 2)}) + ${f(ROUND - MARGIN)};
  float d = length(max(e, 0.0)) - ${f(ROUND - MARGIN)};
  c = mix(c * shade, vec3(0.17, 0.17, 0.18), 0.75 * smoothstep(-0.016, -0.004, d));
  o = vec4(finish(c), smoothstep(0.5, -0.5, d / max(fwidth(d), 1e-5)));
}`,
  ],
};
