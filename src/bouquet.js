// Procedural geometry for the particle bouquet.
// Every flower, stem, leaf and ribbon is described by points sampled from
// mathematical surfaces, then written into flat typed arrays for one draw call.

import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

const _c = new THREE.Color();
const _v = new THREE.Vector3();

// key light from above and to the left, plus a view direction for rim light
const LIGHT = new THREE.Vector3(0.8, 0.5, 0.34).normalize();
const VIEW = new THREE.Vector3(0.1, 0.3, 0.95).normalize();
const _light = { diffuse: 1, rim: 0 };

/**
 * Brightness of a lit surface point: lambert term plus a grazing-angle rim,
 * so each petal reads as a shape instead of part of a uniform cloud.
 */
function shadeNormal(n, rimStrength = 1) {
  const lambert = Math.max(0, n.dot(LIGHT));
  const facing = Math.abs(n.dot(VIEW));
  const rim = Math.pow(1 - facing, 4) * rimStrength;
  _light.diffuse = 0.14 + 1.05 * lambert;
  _light.rim = Math.min(1.1, rim);
  return _light;
}

/* ------------------------------------------------------------------ */
/* point sink: one flat list for the whole bouquet                      */
/* ------------------------------------------------------------------ */

class Sink {
  constructor() {
    this.open = [];
    this.closed = [];
    this.color = [];
    this.size = [];
    this.start = [];
    this.dur = [];
    this.bloom = [];
    this.seed = [];
    this.twinkle = [];
    this.count = 0;
  }

  add(open, closed, color, size, start, dur, bloom, twinkle, rng) {
    this.open.push(open.x, open.y, open.z);
    this.closed.push(closed.x, closed.y, closed.z);
    this.color.push(color.r, color.g, color.b);
    this.size.push(size);
    this.start.push(start);
    this.dur.push(dur);
    this.bloom.push(bloom);
    this.seed.push(rng());
    this.twinkle.push(twinkle);
    this.count++;
  }
}

/* ------------------------------------------------------------------ */
/* ROSE                                                                */
/* Each petal is a patch of a surface swept around the flower axis:     */
/* a meridian (r, h) that bends outward with the petal's length, and an */
/* angular span that spreads from a narrow claw to a wide, rounded      */
/* blade. Whorls rise and open outward, so the whorls stack into a      */
/* dome with a curled centre - a rose, not a sphere of dots.            */
/* ------------------------------------------------------------------ */

// how far the corners of a petal stop short of its tip (0 = square edge)
const PETAL_CUT = 0.22;

const ROSE_TINTS = {
  red: { base: '#4d0208', mid: '#c00f24', tip: '#ff2f47', rim: '#ff6b80' },
  crimson: { base: '#43010a', mid: '#a80a22', tip: '#f02545', rim: '#ff5f79' },
  pink: { base: '#5c0430', mid: '#d2145e', tip: '#ff4d8d', rim: '#ff7fae' },
  deepPink: { base: '#47041f', mid: '#b30d4f', tip: '#f73c85', rim: '#ff76b4' },
};

const _pp = new THREE.Vector3();
const _n1 = new THREE.Vector3();
const _n2 = new THREE.Vector3();
const _n3 = new THREE.Vector3();
const _n4 = new THREE.Vector3();
const _du = new THREE.Vector3();
const _dv = new THREE.Vector3();
const _nrm = new THREE.Vector3();

/**
 * Point on a petal in flower-local space.
 * u: 0 = base (petal hinge), 1 = rim.  v: -1..1 across the petal.
 * P: { r, y, len, tilt, bend, span, cup, droop, az }
 */
function petalPoint(out, u, v, P) {
  // the corners of a petal stop short of its tip, so the rim is a round arc
  // and the corners fold back, not a straight shelf edge
  const uu = u * (1 - PETAL_CUT * v * v);

  // curvature from the whole turn, so the curl at the tip does not stretch
  // the petal past its length
  const kappa = Math.max(P.bend + P.curl, 0.05) / P.len;
  let th = P.tilt + P.bend * uu;
  // the tip rolls outward: the curled lip of a rose petal
  th += P.curl * smoothstep(0.62, 1, uu);
  const r = P.r + (Math.cos(P.tilt) - Math.cos(th)) / kappa;
  const h = P.y + (Math.sin(th) - Math.sin(P.tilt)) / kappa;

  // narrow claw at the base, broad blade higher up
  const span = P.span * (0.55 + 0.45 * Math.pow(uu, 0.7));
  const phi = P.az + v * span;

  // a spoon: the mid-rib bows away from the axis and the two edges curl up,
  // so the petal is a curved shell, not a flat band around the stem
  const bulge = 1 + P.cup * (1 - v * v) * 0.13;
  const rise = P.edge * (v * v) * Math.pow(uu, 1.2) * P.len * 0.13;
  const droop = P.droop * Math.pow(Math.abs(v), 2.0) * Math.pow(uu, 1.4) * P.len * 0.24;
  const R = r * bulge;

  out.set(Math.sin(phi) * R, h + rise - droop, Math.cos(phi) * R);
  return out;
}

/** Surface normal of the petal at (u, v), in flower-local space. */
function petalNormal(out, u, v, P, e = 0.014) {
  petalPoint(_n1, Math.min(0.998, u + e), v, P);
  petalPoint(_n2, Math.max(0.002, u - e), v, P);
  petalPoint(_n3, u, Math.min(0.998, v + e), P);
  petalPoint(_n4, u, Math.max(-0.998, v - e), P);
  _du.copy(_n1).sub(_n2);
  _dv.copy(_n3).sub(_n4);
  out.crossVectors(_du, _dv).normalize();
  if (out.y < 0) out.negate(); // petals are lit from above
  return out;
}

/**
 * Adds one rose to the sink.
 * cfg: { pos, quat, scale, tint, start, dur, rng, quality }
 */
function addRose(sink, cfg) {
  const { pos, quat, scale, tint, start, dur, rng, quality } = cfg;
  const palette = ROSE_TINTS[tint] || ROSE_TINTS.red;

  const cBase = new THREE.Color(palette.base);
  const cMid = new THREE.Color(palette.mid);
  const cTip = new THREE.Color(palette.tip);
  const cRim = new THREE.Color(palette.rim);
  // paler shades for the inner petals and the heart of the bud
  const cPale = cMid.clone().lerp(cRim, 0.55);
  const cHeart = cRim.clone().lerp(new THREE.Color('#fff0f4'), 0.55);

  const roseMat = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(scale, scale, scale));
  const nMat = new THREE.Matrix3().getNormalMatrix(roseMat);

  const openPt = new THREE.Vector3();
  const closedPt = new THREE.Vector3();
  const col = new THREE.Color();

  // helper: one petal as a curved shell, with a rounded rim and a curled tip
  const addOnePetal = (P, whorlIdx, totalWhorls, mode) => {
    // outer whorls open first, the heart last
    const bloomStart = clamp(0.12 + 0.5 * (whorlIdx / (totalWhorls - 1)), 0, 1);
    const innerFactor = 1 - whorlIdx / (totalWhorls - 1); // 1 outer .. 0 inner

    const nIn = Math.max(50, Math.round((95 + whorlIdx * 8) * quality));
    const nRim = Math.max(24, Math.round((34 + whorlIdx * 4) * quality));

    // body
    for (let i = 0; i < nIn; i++) {
      const u = 0.04 + Math.pow(rng(), 0.9) * 0.93;
      const v = (rng() * 2 - 1) * 0.96;

      petalPoint(_pp, u, v, P.open);
      openPt.copy(_pp).applyMatrix4(roseMat);
      petalPoint(_pp, u, v, P.closed);
      closedPt.copy(_pp).applyMatrix4(roseMat);

      petalNormal(_nrm, u, v, P.open).applyMatrix3(nMat).normalize();
      const light = shadeNormal(_nrm, 1.0);

      let baseC, midC, tipC, rimC;
      if (mode === 'outer') { baseC = cBase; midC = cMid; tipC = cTip; rimC = cRim; }
      else if (mode === 'middle') { baseC = cMid; midC = cTip; tipC = cPale; rimC = cRim; }
      else { baseC = cPale; midC = cTip; tipC = cHeart; rimC = cRim; }

      const tMid = smoothstep(0.03, 0.55, u);
      const tTip = smoothstep(0.45, 1.0, u);
      col.copy(baseC).lerp(midC, tMid).lerp(tipC, tTip * 0.65);
      col.lerp(rimC, 0.02 + 0.11 * Math.pow(Math.abs(v), 2.4));
      col.lerp(rimC, _light.rim * 0.12);
      // the base of a petal sits in shadow, so the gaps between petals read dark
      const depth = 0.05 + 0.95 * smoothstep(0.04, 0.62, u);
      const tone = mode === 'outer' ? 1.0 : mode === 'middle' ? 0.92 : 0.78;
      col.multiplyScalar(tone * light.diffuse * depth * (0.96 + rng() * 0.08));

      sink.add(
        openPt,
        closedPt,
        col,
        (0.58 + rng() * 0.45) * (0.9 + whorlIdx * 0.04),
        start,
        dur,
        clamp(bloomStart + (rng() - 0.5) * 0.08, 0, 1),
        rng() < 0.06 ? 0.45 : 0.04,
        rng
      );
    }

    // rim: the outline that makes each petal readable
    for (let i = 0; i < nRim; i++) {
      const pick = rng();
      let u, v, side = 1;
      if (pick < 0.84) {
        u = rng() < 0.6 ? 0.985 - rng() * 0.015 : 0.92 - rng() * 0.04;
        v = (rng() * 2 - 1) * 0.985;
      } else {
        u = 0.25 + rng() * 0.7;
        v = (pick < 0.92 ? 1 : -1) * (0.965 + rng() * 0.03);
        side = 0.4;
      }

      petalPoint(_pp, u, v, P.open);
      openPt.copy(_pp).applyMatrix4(roseMat);
      petalPoint(_pp, u, v, P.closed);
      closedPt.copy(_pp).applyMatrix4(roseMat);

      petalNormal(_nrm, u, v, P.open).applyMatrix3(nMat).normalize();
      const edge = shadeNormal(_nrm, 1.6);

      let rimC = mode === 'inner' ? cHeart : cRim;
      col.copy(cMid).lerp(cTip, 0.7).lerp(rimC, 0.3 + rng() * 0.25).lerp(new THREE.Color('#fff0f4'), 0.15);
      const depthTone = 0.5 + 0.5 * innerFactor;
      col.multiplyScalar(2.4 * side * depthTone * (0.65 + edge.rim * 0.85) * (0.5 + 0.55 * edge.diffuse));

      sink.add(
        openPt,
        closedPt,
        col,
        1.45 + rng() * 1.0,
        start,
        dur,
        clamp(bloomStart + (rng() - 0.5) * 0.06, 0, 1),
        0.26,
        rng
      );
    }
  };

  const makePetal = (az, cfg) => {
    const tilt = ((cfg.tilt + (rng() - 0.5) * 8) * Math.PI) / 180;
    const open = {
      r: cfg.r * (0.95 + rng() * 0.1),
      y: cfg.y + (rng() - 0.5) * 0.02,
      len: cfg.len * (0.94 + rng() * 0.12),
      tilt,
      bend: cfg.bend * (0.9 + rng() * 0.2),
      curl: cfg.curl * (0.85 + rng() * 0.3),
      span: cfg.span * (0.94 + rng() * 0.12),
      cup: cfg.cup * (0.9 + rng() * 0.2),
      edge: cfg.edge * (0.9 + rng() * 0.2),
      droop: cfg.droop,
      az,
    };
    const closed = {
      r: open.r * 0.32,
      y: open.y + 0.11,
      len: open.len * 0.78,
      tilt: Math.min(open.tilt, 0.1),
      bend: open.bend * 0.28,
      curl: open.curl * 0.35,
      span: open.span * 0.78,
      cup: open.cup * 1.25,
      edge: open.edge * 1.5,
      droop: open.droop * 0.3,
      az,
    };
    return { open, closed };
  };

  // outer whorl: 6 wide, cupped petals that curl outward
  const outerN = 6;
  for (let pi = 0; pi < outerN; pi++) {
    const az = (pi / outerN) * Math.PI * 2 + (rng() - 0.5) * 0.18;
    const P = makePetal(az, { r: 0.11, y: 0.2, len: 0.5, tilt: 42, bend: 0.46, curl: 0.48, span: 0.78, cup: 2.0, edge: 0.85, droop: 0.6 });
    addOnePetal(P, 0, 3, 'outer');
  }
  // middle whorl: 5 smaller petals that curl inward
  const midN = 5;
  for (let pi = 0; pi < midN; pi++) {
    const az = (pi / midN) * Math.PI * 2 + Math.PI / midN + (rng() - 0.5) * 0.16;
    const P = makePetal(az, { r: 0.06, y: 0.33, len: 0.4, tilt: 22, bend: 0.55, curl: 0.34, span: 0.62, cup: 2.3, edge: 0.9, droop: 0.5 });
    addOnePetal(P, 1, 3, 'middle');
  }
  // inner bud: 4 tiny petals, very pale
  const innerN = 4;
  for (let pi = 0; pi < innerN; pi++) {
    const az = (pi / innerN) * Math.PI * 2 + (rng() - 0.5) * 0.2;
    const P = makePetal(az, { r: 0.025, y: 0.44, len: 0.26, tilt: 8, bend: 0.6, curl: 0.25, span: 0.5, cup: 2.5, edge: 1.0, droop: 0.35 });
    addOnePetal(P, 2, 3, 'inner');
  }

  // tight spiral heart: a small, pale centre
  const coreCount = Math.round(40 * quality);
  for (let i = 0; i < coreCount; i++) {
    const t = i / coreCount;
    const ang = t * Math.PI * 6;
    const rad = 0.004 + t * 0.032;
    const h = 0.5 + t * 0.1 + Math.sin(ang * 1.5) * 0.006;
    openPt.set(Math.cos(ang) * rad, h, Math.sin(ang) * rad);
    openPt.applyMatrix4(roseMat);
    closedPt.copy(openPt);
    col.copy(cHeart).multiplyScalar(0.35 + rng() * 0.15);
    sink.add(openPt, closedPt, col, 0.7 + rng() * 0.4, start, dur, 0.6, 0.08, rng);
  }
}

/* ------------------------------------------------------------------ */
/* STEMS                                                               */
/* ------------------------------------------------------------------ */

function addStem(sink, cfg) {
  const { from, to, start, dur, rng, quality } = cfg;
  const radial = new THREE.Vector3(to.x, 0, to.z);
  if (radial.lengthSq() < 1e-4) radial.set(0.2, 0, 0.1);
  radial.normalize();

  const curve = new THREE.CatmullRomCurve3([
    from.clone(),
    from.clone().add(new THREE.Vector3(radial.x * 0.05, 0.6, radial.z * 0.05)),
    to.clone().add(new THREE.Vector3(-radial.x * 0.08, -0.45, -radial.z * 0.08)),
    to.clone(),
  ]);

  const steps = Math.round(110 * quality);
  const p = new THREE.Vector3();
  const cDark = new THREE.Color('#123a17');
  const cMidG = new THREE.Color('#2f8a3a');
  const cLight = new THREE.Color('#6fd874');

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    curve.getPoint(t, p);
    const radius = lerp(0.072, 0.03, Math.pow(t, 0.75));
    for (let k = 0; k < 6; k++) {
      const a = rng() * Math.PI * 2;
      const rr = radius * Math.sqrt(rng());
      const ox = Math.cos(a) * rr + (rng() - 0.5) * 0.012;
      const oz = Math.sin(a) * rr + (rng() - 0.5) * 0.012;
      const target = new THREE.Vector3(p.x + ox, p.y + (rng() - 0.5) * 0.015, p.z + oz);
      const lit = clamp(0.5 - ox / (radius * 3) - 0.35 * oz / (radius * 3), 0, 1);
      _c.copy(cDark).lerp(cMidG, 0.45 + rng() * 0.3).lerp(cLight, lit * 0.7 * (0.4 + rng() * 0.6));
      _c.multiplyScalar(0.7);
      sink.add(target, target, _c, 1.0 + rng() * 0.6, start, dur, 0, 0.04, rng);
    }
  }
}

/* ------------------------------------------------------------------ */
/* LEAVES (and sepals)                                                 */
/* ------------------------------------------------------------------ */

const _leafBasis = new THREE.Matrix4();
const _leafTmp = new THREE.Matrix4();
const _leafRoll = new THREE.Matrix4();
const _leafScale = new THREE.Matrix4();

function leafMatrix(origin, dir, roll, scale) {
  const f = dir.clone().normalize();
  const ref = Math.abs(f.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3().crossVectors(ref, f).normalize();
  const up = new THREE.Vector3().crossVectors(f, side).normalize();
  _leafBasis.makeBasis(f, up, side);
  _leafTmp.makeTranslation(origin.x, origin.y, origin.z);
  _leafTmp.multiply(_leafBasis);
  _leafRoll.makeRotationX(roll || 0);
  _leafTmp.multiply(_leafRoll);
  _leafScale.makeScale(scale, scale, scale);
  _leafTmp.multiply(_leafScale);
  return _leafTmp;
}

/** leaf in local space: x along the leaf 0..1, z across, y thickness.
 *  Pointed oval with a slightly serrated edge and a midrib ridge. */
function leafPoint(out, u, v, P) {
  const base = Math.pow(u, 0.42) * Math.pow(1 - u, 0.32);
  const serr = 1 + 0.08 * Math.sin(u * Math.PI * 11);
  const half = P.width * base * serr;
  const sag = -P.sag * u * u;
  const fold = P.fold * Math.abs(v) * (0.15 + 0.85 * u);
  return out.set(u * P.len, sag + fold, v * half);
}

function leafNormal(out, u, v, P) {
  const e = 0.02;
  leafPoint(_n1, Math.min(0.99, u + e), v, P);
  leafPoint(_n2, Math.max(0.01, u - e), v, P);
  leafPoint(_n3, u, Math.min(0.99, v + e), P);
  leafPoint(_n4, u, Math.max(-0.99, v - e), P);
  _du.copy(_n1).sub(_n2);
  _dv.copy(_n3).sub(_n4);
  out.crossVectors(_du, _dv).normalize();
  if (out.y < 0) out.negate();
  return out;
}

function addLeaf(sink, cfg) {
  const { origin, dir, roll, size, start, dur, rng, quality, palette, bloom } = cfg;
  const P = { len: 1, width: 0.46, sag: 0.14, fold: 0.1 };
  const m = leafMatrix(origin, dir, roll, size).clone();
  const nMat = new THREE.Matrix3().getNormalMatrix(m);

  const cDark = new THREE.Color(palette[0]);
  const cMid = new THREE.Color(palette[1]);
  const cLight = new THREE.Color(palette[2]);
  const col = new THREE.Color();
  const openPt = new THREE.Vector3();

  // a few leaves are darker on the back
  const back = rng() < 0.35;

  const nIn = Math.round(170 * quality);
  for (let i = 0; i < nIn; i++) {
    const u = 0.04 + Math.pow(rng(), 0.8) * 0.94;
    const v = (rng() * 2 - 1) * 0.94;
    leafPoint(openPt, u, v, P);
    leafNormal(_nrm, u, v, P).applyMatrix3(nMat).normalize();
    const light = shadeNormal(_nrm, 0.9);
    openPt.applyMatrix4(m);
    col.copy(cDark).lerp(cMid, 0.3 + 0.55 * Math.pow(u, 0.7));
    col.lerp(cLight, 0.35 * Math.pow(Math.abs(v), 2.6) * u);
    col.lerp(cLight, _light.rim * 0.3);
    let mult = (0.3 + 0.62 * light.diffuse) * (0.9 + rng() * 0.2);
    if (back) mult *= 0.62;
    col.multiplyScalar(mult);
    sink.add(openPt, openPt, col, 0.75 + rng() * 0.45, start, dur, bloom, 0.05, rng);
  }

  // denser dotted rim: the outline that reads as a leaf
  const nRim = Math.round(90 * quality);
  for (let i = 0; i < nRim; i++) {
    const u = 0.05 + rng() * 0.94;
    const v = (rng() < 0.5 ? -1 : 1) * (0.92 + rng() * 0.08);
    leafPoint(openPt, u, v, P);
    openPt.applyMatrix4(m);
    col.copy(cMid).lerp(cLight, 0.5 + rng() * 0.35).multiplyScalar(back ? 0.55 : 0.75);
    sink.add(openPt, openPt, col, 0.85 + rng() * 0.45, start, dur, bloom, 0.16, rng);
  }

  // midrib down the centre
  const nVein = Math.round(42 * quality);
  for (let i = 0; i < nVein; i++) {
    const u = 0.04 + (i / nVein) * 0.94;
    leafPoint(openPt, u, 0, P);
    openPt.applyMatrix4(m);
    col.copy(cMid).lerp(cLight, 0.55).multiplyScalar(back ? 0.5 : 0.8);
    sink.add(openPt, openPt, col, 0.8 + rng() * 0.35, start, dur, bloom, 0.08, rng);
  }
}

/* ------------------------------------------------------------------ */
/* WRAPPING PAPER                                                      */
/* A cone of soft dots: 4 overlapping sheets, lightest along the rim   */
/* and the fold lines, dim overall so the roses stay the focus.        */
/* ------------------------------------------------------------------ */

function addWrapPaper(sink, cfg) {
  const { start, dur, rng, quality } = cfg;
  const cPaper = new THREE.Color('#e8ddd6'); // soft warm off-white paper
  const cBlush = new THREE.Color('#edd0d6'); // pale blush
  const cEdge = new THREE.Color('#f6ecea'); // brighter paper edge
  const cCrease = new THREE.Color('#d8ccc4'); // dim crease
  const col = new THREE.Color();
  const p = new THREE.Vector3();

  // tall cone of paper panels: narrow at the ribbon, wide at the top.
  // panels are narrow arcs with gaps between them, so it reads as wrapped
  // paper sheets, not a solid pot.
  const yBot = -1.35;
  const yTop = -0.15;
  const rBot = 0.18;
  const rTop = 0.62;
  const rAt = (y) => rBot + (rTop - rBot) * ((y - yBot) / (yTop - yBot));

  // 4 flat-ish panels with gaps between them
  const sheets = [
    { a0: 2.3, a1: 3.0, yTop: -0.05, yBot: -1.3, notch: 0 }, // back, rises highest
    { a0: 1.3, a1: 1.95, yTop: -0.22, yBot: -1.3, notch: 0 }, // left
    { a0: 4.35, a1: 5.0, yTop: -0.22, yBot: -1.3, notch: 0 }, // right
    { a0: -0.22, a1: 0.22, yTop: -0.5, yBot: -1.3, notch: 1 }, // front, lower, more open
  ];

  const sampleSheet = (sh) => {
    // body: dim paper dust, denser toward the bottom
    const nBody = Math.round(110 * quality);
    for (let i = 0; i < nBody; i++) {
      let phi = sh.a0 + rng() * (sh.a1 - sh.a0);
      if (sh.notch) {
        const c = (sh.a0 + sh.a1) / 2;
        if (Math.abs(phi - c) < 0.2 && rng() < 0.85) continue;
      }
      const y = sh.yBot + rng() * (sh.yTop - sh.yBot);
      const r = rAt(y) * (0.985 + rng() * 0.03);
      p.set(Math.cos(phi) * r, y, Math.sin(phi) * r);

      col.copy(cPaper).lerp(cBlush, 0.25 + rng() * 0.35);
      col.multiplyScalar(0.22 + rng() * 0.1); // dim: clearly behind the roses
      sink.add(p, p, col, 0.7 + rng() * 0.4, start, dur, 0, 0.04, rng);
    }

    // top edge: an open, slightly curved line of dots, brightest at the edge
    const nEdge = Math.round(46 * quality);
    for (let i = 0; i < nEdge; i++) {
      // only the central part of each sheet top, so sheet tops read as
      // separate curved lines with gaps between them
      const frac = 0.12 + (i / nEdge) * 0.76;
      let phi = sh.a0 + frac * (sh.a1 - sh.a0) + (rng() - 0.5) * 0.05;
      if (sh.notch && Math.abs(phi - (sh.a0 + sh.a1) / 2) < 0.2 && rng() < 0.7) continue;
      const curve = Math.sin((phi - sh.a0) / (sh.a1 - sh.a0) * Math.PI) * 0.06;
      const y = sh.yTop + curve + (rng() - 0.5) * 0.02;
      const r = rAt(y) * (0.995 + rng() * 0.01);
      p.set(Math.cos(phi) * r, y, Math.sin(phi) * r);
      col.copy(cEdge).multiplyScalar(0.55 + rng() * 0.2);
      sink.add(p, p, col, 0.85 + rng() * 0.4, start, dur, 0, 0.1, rng);
    }

    // creases: straight vertical lines running down the sheet
    const nCreases = sh.notch ? 1 : 2;
    for (let f = 0; f < nCreases; f++) {
      const phi = sh.a0 + (f + 0.6) * ((sh.a1 - sh.a0) / (nCreases + 1.2)) + (rng() - 0.5) * 0.08;
      const nLine = Math.round(30 * quality);
      for (let i = 0; i < nLine; i++) {
        const frac = i / nLine;
        const y = sh.yTop - frac * (sh.yTop - sh.yBot) * 0.85;
        const r = rAt(y) * (0.998 + (rng() - 0.5) * 0.004);
        p.set(Math.cos(phi) * r, y, Math.sin(phi) * r);
        col.copy(cCrease).multiplyScalar(0.32 + (1 - frac) * 0.15);
        sink.add(p, p, col, 0.65 + rng() * 0.3, start, dur, 0, 0.05, rng);
      }
    }
  };

  sheets.forEach(sampleSheet);

  // overlaps: sparse dim dots where sheets cross
  const seams = [2.3, 3.0, 1.3, 1.95, 4.35, 5.0];
  seams.forEach((phi) => {
    const n = Math.round(6 * quality);
    for (let i = 0; i < n; i++) {
      const y = yBot + rng() * (yTop - yBot);
      const r = rAt(y) * 1.005;
      p.set(Math.cos(phi) * r, y, Math.sin(phi) * r);
      col.copy(cPaper).multiplyScalar(0.2 + rng() * 0.1);
      sink.add(p, p, col, 0.6 + rng() * 0.3, start, dur, 0, 0.04, rng);
    }
  });
}

/* ------------------------------------------------------------------ */
/* GOLDEN WRAP + BOW                                                   */
/* ------------------------------------------------------------------ */

function addWrap(sink, cfg) {
  const { start, dur, rng, quality } = cfg;
  const golds = ['#a86a1c', '#e0a94a', '#ffd98a', '#fff0c4'].map((c) => new THREE.Color(c));
  const col = new THREE.Color();
  const p = new THREE.Vector3();

  const pickGold = (t) => {
    col.copy(golds[0]).lerp(golds[2], 0.4 + 0.55 * t);
    if (rng() < 0.22) col.lerp(golds[3], 0.65);
    col.multiplyScalar(0.95 + rng() * 0.6);
  };

  // ribbon spiralling around the gathered stems
  const turns = 3.1;
  const nRibbon = Math.round(420 * quality);
  for (let i = 0; i < nRibbon; i++) {
    const t = i / nRibbon;
    const ang = t * turns * Math.PI * 2;
    const y = lerp(-1.02, -0.48, t) + Math.sin(ang * 2) * 0.012;
    const r = 0.3 - 0.02 * t + Math.sin(ang) * 0.008;
    for (let k = 0; k < 2; k++) {
      const yy = y + (k === 0 ? -0.022 : 0.022) * (1 + 0.2 * Math.sin(ang));
      p.set(Math.cos(ang) * r, yy, Math.sin(ang) * r);
      pickGold(t);
      sink.add(p, p, col, 0.9 + rng() * 0.8, start, dur, 0.02, 0.55, rng);
    }
  }

  // bow: two loops, a knot and two hanging tails, in front of the bundle
  const bowY = -0.56;
  const bowZ = 0.3;
  const loop = (side) => {
    const cx = side * 0.13;
    const n = Math.round(170 * quality);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = 1 + 0.06 * Math.sin(a * 3);
      const lx = cx + Math.cos(a) * 0.125 * rr * side;
      const ly = bowY + Math.sin(a) * 0.1 * rr;
      const lz = bowZ + 0.055 * (1 - Math.cos(a)) * 0.7 - Math.abs(Math.sin(a)) * 0.02;
      for (let k = -1; k <= 1; k++) {
        p.set(lx + k * 0.006, ly, lz + k * 0.02);
        pickGold(0.4 + 0.4 * Math.sin(a));
        sink.add(p, p, col, 0.85 + rng() * 0.85, start, dur, 0.02, 0.6, rng);
      }
    }
  };
  loop(1);
  loop(-1);

  const knotN = Math.round(50 * quality);
  for (let i = 0; i < knotN; i++) {
    p.set((rng() - 0.5) * 0.055, bowY + (rng() - 0.5) * 0.055, bowZ + 0.05 + (rng() - 0.5) * 0.04);
    pickGold(0.8);
    sink.add(p, p, col, 1.0 + rng() * 0.9, start, dur, 0.02, 0.7, rng);
  }

  const tail = (side) => {
    const n = Math.round(130 * quality);
    const c = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.02, bowY - 0.02, bowZ + 0.03),
      new THREE.Vector3(side * 0.1, bowY - 0.16, bowZ + 0.06),
      new THREE.Vector3(side * 0.17, bowY - 0.33, bowZ + 0.05),
      new THREE.Vector3(side * 0.12, bowY - 0.5, bowZ + 0.01),
    ]);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      c.getPoint(t, p);
      for (let k = -1; k <= 1; k++) {
        p.x += k * 0.014 * (1 - t);
        pickGold(0.5);
        sink.add(p, p, col, 0.8 + rng() * 0.7, start, dur, 0.02, 0.5, rng);
        p.x -= k * 0.014 * (1 - t);
      }
    }
  };
  tail(1);
  tail(-1);
}

/* ------------------------------------------------------------------ */
/* BOUQUET                                                             */
/* ------------------------------------------------------------------ */

// a compact dome: the flowers overlap so the bunch reads as one mass
const FLOWERS = [
  { p: [0.0, 1.02, 0.2], s: 0.66, az: 0.4, tint: 'red' }, // the central rose (big)
  { p: [-0.62, 0.84, 0.26], s: 0.53, az: -0.72, tint: 'deepPink' }, // side
  { p: [0.64, 0.86, 0.22], s: 0.53, az: 0.92, tint: 'crimson' }, // side
  { p: [-0.5, 0.62, -0.28], s: 0.47, az: -2.0, tint: 'crimson' }, // behind
  { p: [0.52, 0.64, -0.26], s: 0.47, az: 1.85, tint: 'pink' }, // behind
];

/** Direction each flower head faces: mostly at the viewer, tilted outward. */
function flowerAxis(f) {
  return new THREE.Vector3(f.p[0] * 0.3, 0.78, f.p[2] * 0.3 + 0.95).normalize();
}

const LEAF_PALETTE = ['#0b220e', '#1e6a2a', '#6ccb70'];

/**
 * Builds every particle of the bouquet.
 * @param {number} quality  point multiplier (1 = desktop, ~0.6 = mobile)
 */
export function buildBouquet(quality = 1) {
  const rng = mulberry32(20260214);
  const sink = new Sink();
  const baseY = -1.16;

  // 1. stems first, then leaves, then flowers, then the wrap
  FLOWERS.forEach((f, i) => {
    const axis = flowerAxis(f);
    // the stem ends inside the calyx, along the flower's own axis
    const to = new THREE.Vector3(
      f.p[0] - axis.x * 0.14 * f.s,
      f.p[1] - axis.y * 0.14 * f.s,
      f.p[2] - axis.z * 0.14 * f.s
    );
    const from = new THREE.Vector3((rng() - 0.5) * 0.1, baseY + (rng() - 0.5) * 0.06, (rng() - 0.5) * 0.1);
    // stems climb one after another and take a good part of the intro
    addStem(sink, { from, to, start: i * 0.02, dur: 0.13, rng, quality });

    const radial = new THREE.Vector3(to.x, 0, to.z);
    if (radial.lengthSq() < 1e-4) radial.set(0.3, 0, 0.2);
    radial.normalize();
          const nLeaves = i < 3 ? 1 : 0;
    for (let li = 0; li < nLeaves; li++) {
      const t = 0.44 + li * 0.24 + rng() * 0.08;
      const anchor = new THREE.Vector3(
        lerp(from.x, to.x, t) + radial.x * 0.02,
        lerp(from.y, to.y, t),
        lerp(from.z, to.z, t) + radial.z * 0.02
      );
      const side = li % 2 === 0 ? 1 : -1;
      const dir = new THREE.Vector3(
        radial.x + side * radial.z * 0.7 + (rng() - 0.5) * 0.4,
        0.34 - t * 0.7,
        radial.z - side * radial.x * 0.7 + (rng() - 0.5) * 0.4
      ).normalize();
      addLeaf(sink, {
        origin: anchor,
        dir,
        roll: (rng() - 0.5) * 0.9,
        size: 0.5 + rng() * 0.3,
        start: 0.18 + i * 0.018 + li * 0.02,
        dur: 0.24,
        rng,
        quality,
        palette: LEAF_PALETTE,
        bloom: 0,
      });
    }
  });

  // 2. a collar of leaves around and between the flowers fills the gaps
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.6;
    const r = 0.55 + rng() * 0.2;
    const y = -0.05 + rng() * 0.15;
    addLeaf(sink, {
      origin: new THREE.Vector3(Math.cos(a) * r * 0.6, y - 0.16, Math.sin(a) * r * 0.6),
      dir: new THREE.Vector3(Math.cos(a), 0.62 + rng() * 0.3, Math.sin(a)).normalize(),
      roll: (rng() - 0.5) * 1.4,
      size: 0.5 + rng() * 0.3,
      start: 0.28 + rng() * 0.08,
      dur: 0.24,
      rng,
      quality: quality * 0.8,
      palette: LEAF_PALETTE,
      bloom: 0,
    });
  }

  // 2b. wrapping paper around the stems, before the roses bloom
  addWrapPaper(sink, { start: 0.0, dur: 0.2, rng, quality });

  // 3. roses
  FLOWERS.forEach((f, i) => {
    const pos = new THREE.Vector3(f.p[0], f.p[1], f.p[2]);
    // turn the open face of each rose toward the camera: the face of a rose,
    // with its rings of petal rims, is what the eye recognises
    const axis = flowerAxis(f);
    const quat = new THREE.Quaternion()
      .setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.az));

    addRose(sink, {
      pos,
      quat,
      scale: f.s,
      tint: f.tint,
      start: 0.4 + i * 0.03,
      dur: 0.28,
      rng,
      quality,
    });

    // green sepals hugging the base of each flower
    const sepalDir = new THREE.Vector3(f.p[0], 0, f.p[2]);
    if (sepalDir.lengthSq() < 1e-4) sepalDir.set(0.4, 0, 0.3);
    sepalDir.normalize();
    for (let s = 0; s < 3; s++) {
      const a = (s / 3) * Math.PI * 2 + rng();
      const dir = new THREE.Vector3(
        sepalDir.x * 0.9 + Math.cos(a) * 0.55,
        0.28,
        sepalDir.z * 0.9 + Math.sin(a) * 0.55
      ).normalize();
      addLeaf(sink, {
        origin: new THREE.Vector3(f.p[0], f.p[1] - 0.14 * f.s, f.p[2]),
        dir,
        roll: (rng() - 0.5) * 1.2,
        size: 0.22 * f.s * 2.2,
        start: 0.36 + i * 0.03,
        dur: 0.24,
        rng,
        quality: quality * 0.32,
        palette: ['#0a200d', '#22682c', '#5fb765'],
        bloom: 0,
      });
    }
  });

  // 4. golden wrap
  addWrap(sink, { start: 0.6, dur: 0.2, rng, quality });

  const count = sink.count;
  const positions = new Float32Array(sink.open);
  const closed = new Float32Array(sink.closed);
  const colors = new Float32Array(sink.color);
  const sizes = new Float32Array(sink.size);
  const starts = new Float32Array(sink.start);
  const durs = new Float32Array(sink.dur);
  const blooms = new Float32Array(sink.bloom);
  const seeds = new Float32Array(sink.seed);
  const twinkles = new Float32Array(sink.twinkle);

  // where each particle flies in from
  // start each particle up to a few units out, always behind the bouquet, so
  // nothing ever flies into the camera and blows up into a giant sprite
  const scatter = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const th = rng() * Math.PI * 2;
    const r = 2.2 + rng() * 3.4;
    scatter[i * 3] = Math.cos(th) * r * 0.85;
    scatter[i * 3 + 1] = Math.sin(th) * r * 0.75 + 0.4;
    scatter[i * 3 + 2] = -(0.6 + rng() * 4.2);
  }

  return {
    count,
    positions,
    closed,
    scatter,
    colors,
    sizes,
    starts,
    durs,
    blooms,
    seeds,
    twinkles,
  };
}

/** One rose on its own, for close-up checks. */
export function buildSoloRose(quality = 1.6) {
  const rng = mulberry32(4242);
  const sink = new Sink();
  addRose(sink, {
    pos: new THREE.Vector3(0, 0, 0),
    quat: new THREE.Quaternion(),
    scale: 1,
    tint: 'red',
    start: 0,
    dur: 0.01,
    rng,
    quality,
  });
  return {
    count: sink.count,
    positions: new Float32Array(sink.open),
    closed: new Float32Array(sink.closed),
    scatter: new Float32Array(sink.open),
    colors: new Float32Array(sink.color),
    sizes: new Float32Array(sink.size),
    starts: new Float32Array(sink.start),
    durs: new Float32Array(sink.dur),
    blooms: new Float32Array(sink.bloom),
    seeds: new Float32Array(sink.seed),
    twinkles: new Float32Array(sink.twinkle),
  };
}
