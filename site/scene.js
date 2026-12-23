// The stack: four solid slabs in one 3D scene. Each one is a thin screen: TV static until it runs, then its picture.
import { SHADERS } from "./shaders.js";
import { block, KEY, PICTURE, plane, ROUND as R, SCREEN, SLAB } from "./shapes.js";

const { w: W, d: D, h: T } = SLAB, DIST = 9.5;
const rad = Math.PI / 180;
const BASE = { yaw: 33 * rad, pitch: 27 * rad };
/** An open slab faces the viewer. The others lie behind it, and look out over its upper edge. */
const NEAR = { yaw: 0, pitch: 90 * rad };

const ease = (p) => p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
class Spring {
  constructor(x, w = 7) {
    this.x = this.to = x;
    this.v = 0;
    this.w = w;
  }
  step(dt) {
    const { w } = this, n = Math.ceil(dt * 120);
    for (let k = 0; k < n; k++) {
      this.v += (-2 * w * this.v - w * w * (this.x - this.to)) * dt / n;
      this.x += this.v * dt / n;
    }
    if (Math.abs(this.v) + Math.abs(this.x - this.to) < 1e-4 * (1 + Math.abs(this.to))) {
      this.x = this.to;
      this.v = 0;
      return false;
    }
    return true;
  }
  jump(x) {
    this.x = this.to = x;
    this.v = 0;
  }
}

/** How far a slab slides out under the pointer, along its own edge, as a drawer does */
const SLIDE = 0.44;
const RIM = Array.from({ length: 28 }, (_, k) => {
  const c = Math.floor(k / 7), a = (c + k % 7 / 6) * Math.PI / 2;
  return [
    (c === 0 || c === 3 ? 1 : -1) * (W / 2 - R) + Math.cos(a) * R,
    (c < 2 ? 1 : -1) * (D / 2 - R) + Math.sin(a) * R,
  ];
});
/** The convex outline of a set of points, as [x, y] corners in order. */
const hull = (pts) => {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => {
    const h = [];
    for (const q of list) {
      while (
        h.length > 1
          && (
            h.at(-1)[0] - h.at(-2)[0]
          ) * (q[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (q[0] - h.at(-2)[0]) <= 0
      )
        h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half(p.reverse())];
};
/** How far right an outline reaches at a height, or -Infinity above and below it. */
const reach = (h, y) => {
  let x = -Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    if (a[1] <= y !== b[1] <= y) x = Math.max(x, a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]));
  }
  return x;
};
/**
 * Where the line of each slab starts: on its right edge, at a height where nothing else lies to the right of it.
 * Heights go from 0, the top of the outline, to 1. "slides" are springs that make the start glide along the edge.
 * Returns [x, y, the height for the name, whether the start is free]. The height for the name never jumps, even if the free edge is in two parts.
 */
function anchors(hulls, slides) {
  return hulls.map((h, i) => {
    const ys = h.map((p) => p[1]);
    const top = Math.min(...ys);
    const tall = Math.max(...ys) - top;
    const far = Math.max(...h.map((p) => p[0]));
    let sum = 0, want = 0;
    // The rightmost point, as an average that slides along the edge while that edge turns past the vertical.
    for (let k = 1; k < 48; k++) {
      const w = Math.exp((reach(h, top + tall * k / 48) - far) / 7);
      sum += w;
      want += w * k / 48;
    }
    want /= sum;
    const room = (t) => {
      const y = top + t * tall, x = reach(h, y);
      return Math.min(...hulls.map((o, j) => j === i ? 99 : x - reach(o, y)));
    };
    const step = 0.5 / tall;
    let to, best = -Infinity;
    for (const m of [7, 3])
      for (let d = 0; d < 1 && to === undefined; d += step)
        for (const t of [want + d, want - d])
          if (to === undefined && t > 0 && t < 1 && [t, t - m / tall, t + m / tall].every((v) => room(v) > 2)) to = t;
    if (to === undefined) for (let t = step; t < 1; t += step) {
      const r = Math.min(room(t), 12) - Math.abs(t - want);
      if (r > best) {
        best = r;
        to = t;
      }
    }
    const s = slides[i];
    if (!Number.isFinite(s.x)) s.jump(to);
    s.to = to;
    const t = room(s.x) > 1.5 ? s.x : to;
    return [reach(h, top + t * tall), top + t * tall, top + s.x * tall, room(t) > 1.5];
  });
}

/**
 * layers, from the bottom up: { paint(ctx, live), draws the picture. "live" is what live() was given, if anything. }
 * poses: named places [{ x, y, z }, …] of the slabs, for a scene that moves between them. Without it, the slabs form a stack that people can turn and open.
 */
export function createScene(
  canvas,
  layers,
  {
    background,
    onFrame,
    onHover,
    onPick,
    onState,
    canPick,
    key,
    poses,
    pose: first,
    detail = 1,
    still = false,
    calmly = 7,
  }
) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "low-power" });
  if (!gl) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let aniso;
  let programs, slabMesh, screenMesh, keyMesh;
  const build = () => {
    aniso = gl.getExtension("EXT_texture_filter_anisotropic");
    programs = Object.fromEntries(Object.entries(SHADERS).map(([name, src]) => {
      const pr = gl.createProgram();
      src.forEach((s, i) => {
        const sh = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
        gl.shaderSource(sh, s);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`${name}: ${gl.getShaderInfoLog(sh)}`);
        gl.attachShader(pr, sh);
      });
      ["aPos", "aNor"].forEach((a, i) => gl.bindAttribLocation(pr, i, a));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      const at = {};
      for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) {
        const u = gl.getActiveUniform(pr, i).name;
        at[u.replace("[0]", "")] = gl.getUniformLocation(pr, u);
      }
      return [name, { pr, at }];
    }));
    slabMesh = mesh(block(SLAB, R, 0.012));
    screenMesh = mesh(plane);
    if (label) {
      keyMesh = mesh(block(KEY, 0.055, 0.018));
      load(label);
    }
    L.forEach(load);
  };
  const mesh = (data) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    return { vao, n: data.length / 6 };
  };
  const send = (l) => {
    gl.bindTexture(gl.TEXTURE_2D, l.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, l.picture);
    gl.generateMipmap(gl.TEXTURE_2D);
  };
  const load = (l) => {
    l.tex = gl.createTexture();
    send(l);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso)
      gl.texParameterf(
        gl.TEXTURE_2D,
        aniso.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT))
      );
  };
  const L = layers.map((l) => {
    const c = document.createElement("canvas"), much = (l.scale ?? 2) * detail;
    c.width = PICTURE.w * much;
    c.height = PICTURE.h * much;
    const g = c.getContext("2d");
    g.scale(much, much);
    l.paint(g);
    return {
      source: l,
      picture: c,
      x: new Spring(0, calmly),
      y: new Spring(0, calmly),
      z: new Spring(0, calmly),
      dim: new Spring(1, 9),
      slide: new Spring(undefined, 15),
      from: new Spring(undefined, 15),
      out: new Spring(0, 13),
      shift: 0,
      tune: still ? 1 : 0,
      turn: 0,
    };
  });
  /** What is written on the key */
  const label = key && { picture: document.createElement("canvas") };
  const write = () => {
    const c = label.picture;
    c.width = 1024;
    c.height = Math.round(1024 * KEY.d / KEY.w);
    key(c.getContext("2d"), c.width, c.height);
  };
  if (label) write();
  // What a layer needs before it can paint, such as a picture
  layers.forEach((l, i) => l.ready?.then(() => repaint(L[i])));
  const repaint = (l, live) => {
    l.source.paint(l.picture.getContext("2d"), live);
    send(l);
    if (!live) wake();
  };
  build();
  // The browser may take the graphics card away and give it back later.
  canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => {
    build();
    draw();
    wake();
  });

  let spread = 0.7;
  let turn = 0;
  let picked = -1;
  let steady = false;
  let hover = -1;
  let focused = -1;
  let limit = Infinity;
  let pose = first;
  let grid = [300, 195];
  let tweens = [];
  /** The free room for the stack, and for the open slab */
  let rooms = [{ x: 0, y: 0, w: 1, h: 1 }];
  let size = [1, 1];
  let time = 3;
  let wide = 0;
  let frame = 0;
  let last = 0;
  let seen = true;
  /** When Deploy was pressed */
  let pressed = -Infinity;
  let vp = new Float32Array(16);
  let eye = [0, 0, 9];
  let basis;
  let outlines = [];
  const slow = poses ? calmly : 6;
  const cam = {
    yaw: new Spring(BASE.yaw, slow),
    pitch: new Spring(BASE.pitch, slow),
    f: new Spring(600, slow),
    cx: new Spring(0, slow),
    cy: new Spring(0, slow),
    px: new Spring(0, 5),
    py: new Spring(0, 5),
    peek: new Spring(0, 6),
    tie: new Spring(1, 5),
    call: new Spring(0, 9),
    rise: new Spring(0, 16),
  };

  const places = (sel, gap) => L.map((_, i) => {
    if (sel < 0) return { y: (i - 1.5) * gap, z: 0 };
    // The open slab is the front card of a deck, and the others keep their order behind it.
    const behind = i === sel ? 0 : L.length - i - (i < sel ? 1 : 0);
    return { y: -0.42 * behind, z: -0.2 * behind };
  });
  const look = (yaw, pitch) => {
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const b = [sy * cp, sp, cy * cp];
    return { r: [cy, 0, -sy], u: [-sy * sp, cp, -cy * sp], b, eye: b.map((v) => v * DIST) };
  };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const project = (q, { r, u, b }) => {
    const z = DIST - dot(q, b);
    return [dot(q, r) / z, dot(q, u) / z];
  };
  // Aim the camera so that the slabs fill the free area.
  function aim(jump) {
    const view = poses || picked < 0 ? BASE : NEAR, area = picked < 0 ? rooms[0] : rooms[1] ?? rooms[0];
    const at = poses ? poses[pose] : places(picked, spread);
    const v = look(view.yaw + turn, view.pitch);
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    const fitAt = poses || picked >= 0 ? at : places(-1, Math.max(spread, 0.7));
    fitAt.forEach((a) => {
      for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, D / 2]) for (const y of [-T / 2, T / 2 + 0.03]) {
        const [px, py] = project([(a.x ?? 0) + x, a.y + y, a.z + z], v);
        x0 = Math.min(x0, px);
        x1 = Math.max(x1, px);
        y0 = Math.min(y0, py);
        y1 = Math.max(y1, py);
      }
    });
    const f = Math.min(area.w / (x1 - x0), area.h / (y1 - y0));
    if (picked >= 0) wide = f * SCREEN.w / (DIST - dot([0, at[picked].y, at[picked].z], v.b));
    const to = {
      yaw: view.yaw + turn,
      pitch: view.pitch,
      f,
      cx: area.x + area.w / 2 - f * (x0 + x1) / 2,
      cy: area.y + area.h / 2 + f * (y0 + y1) / 2,
    };
    const put = (s, x) => {
      if (jump || calm.matches || !seen) s.jump(x);
      else s.to = x;
    };
    for (const [k, x] of Object.entries(to)) {
      cam[k].w = grab?.moved ? 26 : slow;
      put(cam[k], x);
    }
    L.forEach((l, i) => {
      // The top slab stays where it is as long as it carries Deploy.
      const away = i === hover && i !== picked && !(cam.call.to && i === L.length - 1);
      const dim = poses || picked < 0 || i === picked ? away ? 1.1 : 1 : away ? 0.95 : 0.42;
      put(l.out, away ? 1 : 0);
      put(l.dim, dim);
      if (l.pulled && !jump && !calm.matches && seen) return;
      put(l.x, at[i].x ?? 0);
      put(l.y, at[i].y);
      // One that lies behind the open one comes up a little under the pointer.
      put(l.z, at[i].z - (away && picked >= 0 ? 0.035 : 0));
    });
    if (seen) wake();
    else draw();
  }

  /**
   * Takes a card out of the deck, toward the viewer, and puts it where aim() wants it: it never goes through another one.
   * The card comes out far enough while the rest moves, and then rises or sinks beside the others.
   */
  function pull(l) {
    const mine = l.pulled = {};
    for (const k of ["y", "z"]) l[k].w = 11;
    l.z.to = 2.15;
    setTimeout(() => {
      if (l.pulled !== mine) return;
      l.pulled = undefined;
      aim();
      setTimeout(() => {
        if (!l.pulled) l.y.w = l.z.w = calmly;
      }, 700);
    }, 260);
  }

  function draw() {
    if (size[0] < 2) return;
    const [w, h] = size;
    const v = basis = look(cam.yaw.x + cam.px.x, cam.pitch.x + cam.py.x);
    const { r, u, b } = v;
    const f = cam.f.x;
    const n = 1;
    const far = 40;
    eye = v.eye;
    const P = [
      2 * f / w, 0, 0, 0, 0, 2 * f / h, 0, 0, 1 - 2 * cam.cx.x / w, 2 * cam.cy.x / h - 1, -(far + n) / (far - n), -1,
      0, 0, -2 * far * n / (far - n), 0,
    ];
    const V = [r[0], u[0], b[0], 0, r[1], u[1], b[1], 0, r[2], u[2], b[2], 0, 0, 0, -DIST, 1];
    for (let c = 0; c < 4; c++)
      for (let q = 0; q < 4; q++)
        vp[c * 4 + q] = P[q] * V[c * 4] + P[4 + q] * V[c * 4 + 1] + P[8 + q] * V[c * 4 + 2] + P[12 + q] * V[c * 4 + 3];
    const screen = (q) => {
      const [x, y] = project(q, v);
      return [cam.cx.x + f * x, cam.cy.x - f * y];
    };
    const outline = (l, d) => hull(
      RIM.flatMap(([x, z]) => [T / 2, -T / 2].map((y) => screen([l.x.x + x + d, l.y.x + y, l.z.x + z])))
    );
    // The slab under the pointer comes out along its long edge, toward the viewer and the names, but never as far as the names.
    const rest = L.map((l) => outline(l, 0));
    L.forEach((l, i) => {
      l.shift = l.out.x * Math.max(
        0,
        Math.min(
          SLIDE,
          picked >= 0 ? 0 : (
            limit - Math.max(...rest[i].map((p) => p[0]))
          ) * (DIST - dot([l.x.x, l.y.x, l.z.x], b) - 1.8) / (f * Math.max(0.3, r[0]))
        )
      );
    });
    outlines = L.map((l, i) => l.shift ? outline(l, l.shift) : rest[i]);
    const at = new Float32Array(L.flatMap((l) => [l.x.x + l.shift, l.y.x, l.z.x]));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(...background, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const use = (name, i, dim) => {
      const { pr, at: a } = programs[name];
      gl.useProgram(pr);
      gl.uniformMatrix4fv(a.uVP, false, vp);
      gl.uniform3fv(a.uSlab, at);
      gl.uniform3fv(a.uEye, eye);
      gl.uniform1f(a.uDim, dim);
      gl.uniform3f(a.uAt, at[i * 3], at[i * 3 + 1], at[i * 3 + 2]);
      if (a.uBase) gl.uniform3f(a.uBase, 0.055, 0.055, 0.06);
      return a;
    };
    const top = L.length - 1, since = (performance.now() - pressed) / 1e3;
    L.forEach((l, i) => {
      use("slab", i, 0.45 + 0.55 * l.dim.x);
      gl.bindVertexArray(slabMesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, slabMesh.n);
      gl.bindTexture(gl.TEXTURE_2D, l.tex);
      const a = use("screen", i, l.dim.x);
      gl.uniform1f(a.uTime, time);
      gl.uniform1f(a.uTune, Math.max(l.tune, cam.peek.x * 0.32));
      gl.uniform1f(a.uSeed, i + 1);
      gl.uniform2f(a.uGrid, ...grid);
      gl.uniform1f(a.uCall, i === top ? cam.call.x : 0);
      gl.uniform1f(a.uRise, KEY.h * cam.rise.x);
      gl.uniform1f(a.uPress, since < 3 ? since - (top - i) * 0.11 : 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(screenMesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, screenMesh.n);
      gl.disable(gl.BLEND);
    });
    // The key's top, above the slab
    const rise = at[top * 3 + 1] + T / 2 + Math.max(0.005, KEY.h * cam.rise.x);
    if (label && (cam.rise.x > 0.001 || since < 0.6)) {
      gl.bindTexture(gl.TEXTURE_2D, label.tex);
      const a = use("key", top, 1);
      gl.uniform3f(a.uAt, at[top * 3], rise - KEY.h / 2, at[top * 3 + 2]);
      gl.uniform2f(a.uGrid, ...grid);
      gl.uniform1f(a.uPress, since < 0.6 ? since : 0);
      gl.bindVertexArray(keyMesh.vao);
      gl.drawArrays(gl.TRIANGLES, 0, keyMesh.n);
    }
    onFrame?.({
      outlines,
      starts: poses ? [] : anchors(outlines, L.map((l) => l.from)),
      heights: poses ? [] : anchors(rest, L.map((l) => l.slide)).map((p) => p[2]),
      tie: cam.tie.x,
      middle: L.map((l) => screen([l.x.x, l.y.x + T / 2, l.z.x])),
      faces: L.map((_, i) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => screen(
        [at[i * 3] + x * SCREEN.w / 2, at[i * 3 + 1] + T / 2 + 0.002, at[i * 3 + 2] + z * SCREEN.d / 2]
      ))),
      key: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => screen([at[top * 3] + x * KEY.w / 2, rise, at[top * 3 + 2] + z * KEY.d / 2])),
    });
  }
  const moving = () => [
    ...Object.values(cam),
    ...L.flatMap((l) => [l.x, l.y, l.z, l.dim, l.out, ...poses ? [] : [l.slide, l.from]]),
  ];
  function tick(t) {
    frame = 0;
    const loud = L.some((l) => l.tune < 1 || l.live?.moving());
    const dt = Math.min(0.12, (t - last) / 1e3 || 0.016);
    let busy = tweens.length > 0;
    tweens = tweens.filter((w) => w(t));
    for (const s of moving()) if (s.step(dt)) busy = true;
    // Static and small things on a screen move slowly: half the frames are enough.
    if (busy || t - last > 30) {
      time += loud && !calm.matches ? Math.min(0.05, (t - last) / 1e3 || 0) : 0;
      for (const l of L) if (l.live && l.tune > 0) {
        const news = l.live.news();
        if (news) repaint(l, news);
      }
      last = t;
      draw();
      if (!poses && L.some((l) => Math.abs(l.slide.to - l.slide.x) + Math.abs(l.from.to - l.from.x) > 2e-3))
        busy = true;
    }
    if (seen && (busy || loud)) frame = requestAnimationFrame(tick);
  }
  const wake = () => {
    if (!frame && seen) frame = requestAnimationFrame(tick);
  };
  const tween = (ms, fn) => new Promise((done) => {
    if (calm.matches || !seen) {
      fn(1);
      wake();
      done();
      return;
    }
    let s;
    tweens.push((t) => {
      s ??= t;
      const p = t === Infinity ? 1 : Math.min(1, (t - s) / ms);
      fn(p);
      if (p === 1) done();
      return p < 1;
    });
    wake();
  });
  // Out of sight, everything jumps to its end, so that nothing waits for it.
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (!seen) {
      const rest = tweens;
      tweens = [];
      rest.forEach((w) => w(Infinity));
      for (const s of moving()) if (s.x !== undefined) s.jump(s.to);
      draw();
    }
    wake();
  }).observe(canvas);

  // ── Hands ──
  // Looks at where the slabs rest, not at the one that slides, so that a slab never moves away from the pointer that called it.
  function hit(x, y) {
    if (!basis) return -1;
    const { r, u, b } = basis;
    const f = cam.f.x;
    const a = (x - cam.cx.x) / f;
    const c = (cam.cy.x - y) / f;
    const d = [0, 1, 2].map((k) => r[k] * a + u[k] * c - b[k]);
    let best = -1, near = 1e9;
    L.forEach((l, i) => {
      const lo = [l.x.x - W / 2, l.y.x - T / 2, l.z.x - D / 2];
      const hi = [l.x.x + W / 2, l.y.x + T / 2, l.z.x + D / 2];
      let t0 = 0, t1 = 1e9;
      for (let k = 0; k < 3; k++) {
        const p = (lo[k] - eye[k]) / d[k], q = (hi[k] - eye[k]) / d[k];
        t0 = Math.max(t0, Math.min(p, q));
        t1 = Math.min(t1, Math.max(p, q));
      }
      if (t0 < t1 && t0 < near) {
        near = t0;
        best = i;
      }
    });
    return best;
  }
  const point = (e) => {
    const b = canvas.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  const hand = () => hover >= 0 && canPick?.(hover) !== false ? "pointer" : "";
  const over = (i) => {
    if (i < 0) i = focused;
    if (i === hover) return;
    hover = i;
    canvas.style.cursor = hand();
    onHover?.(i);
    aim();
  };
  var grab;
  if (!poses) {
    canvas.addEventListener("pointerdown", (e) => {
      grab = {
        x: e.clientX,
        y: e.clientY,
        turn,
        spread,
        i: hit(...point(e)),
        moved: false,
        touch: e.pointerType === "touch",
      };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (grab) {
        const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
        if (!grab.moved && Math.hypot(dx, dy) < 6) return;
        grab.moved = true;
        if (picked >= 0) return;
        canvas.style.cursor = "grabbing";
        turn = Math.max(-0.62, Math.min(0.62, grab.turn - dx / 260));
        if (!grab.touch && picked < 0) spread = Math.max(0.3, Math.min(0.95, grab.spread - dy / 420));
        aim();
        return;
      }
      if (e.pointerType === "touch") return;
      const [x, y] = point(e);
      over(hit(x, y));
      if (!calm.matches && !steady && picked < 0) {
        cam.px.to = -(x / size[0] - 0.5) * 0.1;
        cam.py.to = (y / size[1] - 0.5) * 0.06;
        wake();
      }
    });
    const drop = (e) => {
      if (!grab) return;
      const g = grab;
      grab = undefined;
      canvas.style.cursor = hand();
      if (!g.moved && e.type === "pointerup" && g.i >= 0) onPick?.(g.i);
    };
    canvas.addEventListener("pointerup", drop);
    canvas.addEventListener("pointercancel", drop);
    canvas.addEventListener("pointerleave", () => {
      if (!grab) {
        over(-1);
        cam.px.to = cam.py.to = 0;
        wake();
      }
    });
  }

  /** Tunes a layer to a clearness from 0, static, to 1, its picture. A later call replaces an earlier one. */
  async function tuneTo(l, to, ms) {
    const me = ++l.turn, from = l.tune;
    await tween(ms * Math.max(0.25, Math.abs(to - from)), (p) => {
      if (me === l.turn) l.tune = from + (Math.min(to, to < 1 ? 0.999 : 1) - from) * ease(p);
    });
    if (me === l.turn && to === 1) l.tune = 1;
  }
  return {
    layout(w, h, free, open) {
      size = [w, h];
      rooms = [free, open];
      limit = free.limit ?? Infinity;
      const dpr = Math.min(2, devicePixelRatio || 1);
      const nx = Math.round(Math.max(170, Math.min(460, free.w / 1.75)));
      grid = [nx, Math.round(nx / 1.25)];
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      aim(true);
      L.forEach((l) => {
        l.slide.x = l.from.x = undefined;
      });
      draw();
    },
    hover: over,
    /** Like hover, for the name that has the keyboard. */
    focus(i) {
      focused = i;
      over(-1);
    },
    get picked() {
      return picked;
    },
    /** How wide the screen of the picked layer is, once the camera has arrived. */
    get wide() {
      return wide;
    },
    /** From now on a layer paints what news() returns, unless that is nothing. It is asked again as long as moving() is true, and after wake(). */
    live(i, live) {
      L[i].live = live;
      wake();
    },
    wake,
    /** Lets a layer light up for a moment. */
    flash(i) {
      if (calm.matches || !seen) return;
      L[i].dim.v += 16;
      wake();
    },
    /** While this is on, the stack does not follow the pointer, so that what is under it stays there. */
    steady(on) {
      steady = on;
      if (on) cam.px.to = cam.py.to = 0;
      wake();
    },
    pick(i) {
      const was = picked;
      picked = i;
      over(-1);
      turn = 0;
      cam.px.to = cam.py.to = 0;
      // The one that comes to the front, or leaves it, goes around the others.
      const mover = L[i >= 0 ? i : was];
      if (!calm.matches && seen && mover && (i < 0 ? was : i) < (i < 0 || was < 0 ? L.length - 1 : L.length)) pull(mover);
      if (i >= 0) cam.tie.jump(0);
      else if (was >= 0) {
        if (calm.matches) cam.tie.jump(1);
        else cam.tie.to = 1;
      }
      aim();
    },
    /** Moves everything to another place at the same pace. Resolves when it has arrived. */
    async pose(name, ms = 0) {
      const springs = [...["f", "cx", "cy"].map((k) => cam[k]), ...L.flatMap((l) => [l.x, l.y, l.z])];
      const from = springs.map((s) => s.x), mine = pose = name;
      aim(true);
      const to = springs.map((s) => s.x);
      const at = (p) => {
        if (mine === pose) springs.forEach((s, i) => s.jump(from[i] + (to[i] - from[i]) * p));
      };
      if (!ms) return;
      at(0);
      await tween(ms, (p) => at(p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2));
    },
    redraw: draw,
    /** Deploy stands on the top layer, or has gone down into it. */
    call(on) {
      if (on) pressed = -Infinity;
      for (const s of [cam.call, cam.rise]) if (calm.matches) s.jump(+on);
      else s.to = +on;
      aim();
    },
    /** Deploy was pressed: the key goes all the way down, and the slabs take the hit one after the other. */
    go() {
      if (calm.matches || !seen) return;
      pressed = performance.now();
      cam.rise.w = 42;
      [...L].reverse().forEach((l, k) => setTimeout(() => {
        l.y.v -= 1.5 - k * 0.25;
        l.dim.v += 9 - k;
        wake();
      }, k * 110));
      tween(1500, () => {});
    },
    /** How far Deploy stands out: 1 is as it stands by itself. */
    rise(to) {
      if (!cam.call.to) return;
      // Down is quick, as with a real key. Up again takes its time.
      cam.rise.w = to < 1 ? 42 : 16;
      if (calm.matches) cam.rise.jump(to);
      else cam.rise.to = to;
      wake();
    },
    /** The letters have arrived. */
    write() {
      if (!label) return;
      write();
      send(label);
      wake();
    },
    /** Lets the pictures come faintly through the static. */
    peek(on) {
      cam.peek.to = on && !calm.matches ? 1 : 0;
      wake();
    },
    /** Shows the state of a layer: "off", "starting", "running" or "stopped". Resolves when the picture has caught up. */
    async set(i, state, { now = false, note } = {}) {
      onState?.(i, state, note);
      const l = L[i];
      if (now) {
        l.turn++;
        l.tune = state === "running" ? 1 : 0;
        wake();
        return;
      }
      await tuneTo(l, { off: 0, stopped: 0, starting: 0.42, running: 1 }[state], state === "running" ? 1100 : 900);
    }
  };
}
