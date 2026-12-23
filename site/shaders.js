// How the slabs look: metal edges, and on top a screen that shows static until it is tuned in.
import { KEY, MARGIN, ROUND, SCREEN, SLAB } from "./shapes.js";

/** A number as GLSL wants it: always with a point. */
const f = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

const common = `#version 300 es
precision highp float;
uniform vec3 uSlab[4], uEye, uBase;
uniform float uDim, uGone, uGrain;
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

/** For fragments: a slab that goes away falls apart into grains. */
const falling = `
void fall() {
  vec2 q = fract(floor(gl_FragCoord.xy / uGrain) * vec2(0.1031, 0.1130));
  q += dot(q, q.yx + 33.33);
  if (fract((q.x + q.y) * q.x) < uGone) discard;
}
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
    `${common}${falling}
in vec3 p, n;
out vec4 o;

void main() {
  fall();
  o = vec4(finish(metal(p, normalize(n))), 1.0);
}`,
  ],

  screen: [
    `${common}
uniform mat4 uVP;
uniform vec3 uAt;
uniform float uRise;
in vec3 aPos, aNor;
in vec4 aRect;
in float aHigh;
in vec4 aColor;
out vec3 p, n;
out vec2 uv;
flat out vec4 color;

// Boxes on the screen rise out of it, from left to right.
void main() {
  float rise = 1.0 - pow(1.0 - clamp(uRise * 1.7 - aRect.x * 0.7, 0.0, 1.0), 3.0);
  uv = aRect.xy + (aPos.xz + 0.5) * aRect.zw;
  n = aNor;
  color = aColor;
  p = uAt + vec3((uv.x - 0.5) * ${f(SCREEN.w)}, ${f(SLAB.h / 2 + 0.002)} + aPos.y * aHigh * rise, (uv.y - 0.5) * ${f(SCREEN.d)});
  uv = mix(aRect.xy + aRect.zw * 0.5, uv, 0.995);
  gl_Position = uVP * vec4(p, 1.0);
}`,
    `${common}${falling}
uniform sampler2D uTex;
uniform vec3 uAt;
uniform float uTime, uTune, uSeed, uKey;
uniform vec2 uGrid;
in vec3 p, n;
in vec2 uv;
flat in vec4 color;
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

  float off = pow(1.0 - uTune, 4.0);
  float slip = (wave(uv.y * 9.0 + uTime * 3.0) * 0.5 + wave(uv.y * 46.0 - uTime * 9.0) * 0.16) * off;
  vec2 at = vec2((cell.x + 0.5) / uGrid.x + slip, (cell.y + 0.5) / uGrid.y);
  vec3 rough = textureLod(uTex, at, 2.0).rgb, fine = texture(uTex, uv).rgb;

  float own = hash(vec3(cell.yx, uSeed + 2.0));
  float shown = smoothstep(own * 0.8, own * 0.8 + 0.12, uTune * 1.12 - 0.06) * step(0.0, at.x) * step(at.x, 1.0);
  return mix(vec3(0.98, 0.99, 1.02) * bright, mix(rough, fine, smoothstep(0.74, 1.0, uTune)), shown);
}

void main() {
  fall();
  float shade = mix(0.42, 1.0, light(p).y);
  if (uKey > 0.0) {
    // The shadow of the key: dark right beside it, and longer away from the lamp the higher it stands.
    const vec2 box = vec2(${f(KEY.w)}, ${f(KEY.d)});
    vec2 q = p.xz - uAt.xz;
    shade *= 1.0 - 0.8 * cover(q + LAMP.xz / LAMP.y * uKey * 0.8, box, 0.02 + uKey * 0.22);
    shade *= 1.0 - 0.85 * cover(q, box, 0.02);
  }
  // The sides of the boxes are darker than their tops.
  float side = n.y > 0.5 ? 1.0 : n.z > 0.5 ? 0.74 : 0.58;
  vec3 c = uTune < 1.0 ? tuning() : mix(texture(uTex, uv).rgb, color.rgb, color.a) * side;

  // A thin frame, and round corners
  vec2 e = abs(uv - 0.5) * vec2(${f(SCREEN.w)}, ${f(SCREEN.d)}) - vec2(${f(SCREEN.w / 2)}, ${f(SCREEN.d / 2)}) + ${f(ROUND - MARGIN)};
  float d = length(max(e, 0.0)) - ${f(ROUND - MARGIN)};
  c = mix(c * shade, vec3(0.17, 0.17, 0.18), 0.75 * smoothstep(-0.016, -0.004, d));
  o = vec4(finish(c), smoothstep(0.5, -0.5, d / max(fwidth(d), 1e-5)));
}`,
  ],
};
