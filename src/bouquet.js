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


/* ------------------------------------------------------------------ */
/* Surface sampling helper: takes a BufferGeometry and a count, returns  */
/* an array of Vector3 positions sampled evenly across its triangles.    */
/* ------------------------------------------------------------------ */
function sampleGeometryPoints(geometry, count) {
  const pos = geometry.attributes.position;
  const idx = geometry.index;
  const tris = [];
  const areas = [];
  let totalArea = 0;

  const getVertex = (i) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));

  const nTris = idx ? idx.count / 3 : pos.count / 3;
  for (let t = 0; t < nTris; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const v0 = getVertex(i0);
    const v1 = getVertex(i1);
    const v2 = getVertex(i2);
    const area = new THREE.Vector3().crossVectors(
      new THREE.Vector3().subVectors(v1, v0),
      new THREE.Vector3().subVectors(v2, v0)
    ).length() * 0.5;
    if (area < 1e-12) continue;
    tris.push({ v0, v1, v2 });
    areas.push(area);
    totalArea += area;
  }

  const cum = [];
  let acc = 0;
  for (let i = 0; i < areas.length; i++) {
    acc += areas[i];
    cum.push(acc);
  }

  const result = [];
  for (let s = 0; s < count; s++) {
    const r = Math.random() * totalArea;
    let ti = 0;
    while (ti < cum.length - 1 && r > cum[ti]) ti++;
    const tri = tris[ti];
    const u = Math.random();
    const v = Math.random();
    const su = Math.sqrt(u);
    const a = 1 - su;
    const b = su * (1 - v);
    const c = su * v;
    const pt = new THREE.Vector3(
      tri.v0.x * a + tri.v1.x * b + tri.v2.x * c,
      tri.v0.y * a + tri.v1.y * b + tri.v2.y * c,
      tri.v0.z * a + tri.v1.z * b + tri.v2.z * c
    );
    result.push(pt);
  }
  return result;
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

const ROSE_LAYERS = [
  // petals, base radius, base height, length, tilt(deg), bend, curl, half span, cup, edge, droop
  { n: 3, r: 0.02, y: 0.52, len: 0.334, tilt: 2, bend: 0.45, curl: 0.3, span: 1.26, cup: 2.6, edge: 1.2, droop: 0.5 },
  { n: 4, r: 0.04, y: 0.42, len: 0.444, tilt: 10, bend: 0.576, curl: 0.384, span: 0.94, cup: 2.6, edge: 1.1, droop: 0.5 },
  { n: 5, r: 0.065, y: 0.32, len: 0.479, tilt: 20, bend: 0.68, curl: 0.454, span: 0.75, cup: 2.6, edge: 1.0, droop: 0.55 },
  { n: 6, r: 0.085, y: 0.3, len: 0.5, tilt: 30, bend: 0.628, curl: 0.419, span: 0.63, cup: 2.6, edge: 0.9, droop: 0.6 },
  { n: 6, r: 0.1, y: 0.24, len: 0.52, tilt: 42, bend: 0.576, curl: 0.384, span: 0.63, cup: 2.4, edge: 0.8, droop: 0.65 },
  { n: 7, r: 0.11, y: 0.18, len: 0.54, tilt: 52, bend: 0.52, curl: 0.35, span: 0.56, cup: 2.2, edge: 0.7, droop: 0.7 },
];

const ROSE_TINTS = {
  deepRed: { base: '#2a0006', mid: '#900818', tip: '#e02848', rim: '#ff5878' },
  cream: { base: '#b8a090', mid: '#e8d8c8', tip: '#fff0e4', rim: '#fffaf4' },
  pink: { base: '#5a0428', mid: '#c01458', tip: '#ff4888', rim: '#ff78a8' },
  gold: { base: '#6a4808', mid: '#c09018', tip: '#ffc038', rim: '#ffd870' },
  palePink: { base: '#7a3858', mid: '#c86888', tip: '#ffa8c0', rim: '#ffc8d8' },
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
  const palette = ROSE_TINTS[tint] || ROSE_TINTS.deepRed;

  const cBase = new THREE.Color(palette.base);
  const cMid = new THREE.Color(palette.mid);
  const cTip = new THREE.Color(palette.tip);
  const cRim = new THREE.Color(palette.rim);

  const roseMat = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(scale, scale, scale));
  const nMat = new THREE.Matrix3().getNormalMatrix(roseMat);

  const layerCount = ROSE_LAYERS.length;
  const openPt = new THREE.Vector3();
  const closedPt = new THREE.Vector3();
  const col = new THREE.Color();

  for (let li = 0; li < layerCount; li++) {
    const L = ROSE_LAYERS[li];
    // the outer whorls open first, the heart of the bud last
    const bloomStart = clamp(0.1 + 0.5 * (1 - li / (layerCount - 1)), 0, 1);
    const density = 1;

    for (let pi = 0; pi < L.n; pi++) {
      const step = pi / L.n; // 0..1 around this whorl
      const az = li * 1.17 + step * Math.PI * 2 + (rng() - 0.5) * 0.1;

      const tilt = ((L.tilt + (rng() - 0.5) * 10) * Math.PI) / 180;
      const openP = {
        // stepped outward and upward petal by petal: a spiral, not a ring
        r: L.r * (0.95 + rng() * 0.1) + step * 0.018,
        y: L.y + (rng() - 0.5) * 0.02 + step * 0.016,
        len: L.len * (0.94 + rng() * 0.12),
        tilt,
        bend: L.bend * (0.9 + rng() * 0.2),
        curl: L.curl * (0.85 + rng() * 0.3),
        span: L.span * (0.94 + rng() * 0.12),
        cup: L.cup * (0.9 + rng() * 0.2),
        edge: L.edge * (0.9 + rng() * 0.2),
        droop: L.droop,
        az,
      };
      // closed bud: petals stand up, wrap tight and sit against the axis
      const closedP = {
        r: openP.r * 0.35,
        y: openP.y + 0.12,
        len: openP.len * 0.8,
        tilt: Math.min(openP.tilt, 0.12),
        bend: openP.bend * 0.3,
        curl: openP.curl * 0.4,
        span: openP.span * 0.8,
        cup: openP.cup * 1.3,
        edge: openP.edge * 1.6,
        droop: openP.droop * 0.3,
        az,
      };

      const nIn = Math.max(20, Math.round((200 + li * 10) * quality * density));
      const nRim = Math.max(18, Math.round((36 + li * 4) * quality * density));

      // petal body
      for (let i = 0; i < nIn; i++) {
        const u = 0.05 + Math.pow(rng(), 0.9) * 0.92;
        const v = (rng() * 2 - 1) * 0.97;

        petalPoint(_pp, u, v, openP);
        openPt.copy(_pp).applyMatrix4(roseMat);

        petalPoint(_pp, u, v, closedP);
        closedPt.copy(_pp).applyMatrix4(roseMat);

        petalNormal(_nrm, u, v, openP).applyMatrix3(nMat).normalize();
        const light = shadeNormal(_nrm, 1.0);

        const tMid = smoothstep(0.02, 0.6, u);
        const tTip = smoothstep(0.5, 1.0, u);
        col.copy(cBase).lerp(cMid, tMid).lerp(cTip, tTip * 0.7);
        col.lerp(cRim, 0.02 + 0.13 * Math.pow(Math.abs(v), 2.2));
        col.lerp(cRim, _light.rim * 0.14);
        // the claw of a petal sits deep in shadow: the gap between layers reads
        const depth = 0.04 + 0.96 * smoothstep(0.05, 0.7, u);
        const inner = 0.82 + 0.22 * (1 - li / (layerCount - 1));
        col.multiplyScalar(0.62 * inner * light.diffuse * depth * (0.97 + rng() * 0.06));

        sink.add(
          openPt,
          closedPt,
          col,
          (0.6 + rng() * 0.5) * (0.85 + li * 0.03),
          start,
          dur,
          clamp(bloomStart + (rng() - 0.5) * 0.1, 0, 1),
          rng() < 0.05 ? 0.5 : 0.04,
          rng
        );
      }

      // the rim of each petal: this is what makes the whorls readable
      for (let i = 0; i < nRim; i++) {
        const pick = rng();
        let u;
        let v;
        let side = 1;
        if (pick < 0.86) {
          // top edge, two rows so the outline has some weight
          u = rng() < 0.65 ? 0.982 - rng() * 0.018 : 0.93 - rng() * 0.03;
          v = (rng() * 2 - 1) * 0.99;
        } else {
          // the side edges sit between two petals, so they stay in shadow
          u = 0.3 + rng() * 0.66;
          v = (pick < 0.93 ? 1 : -1) * (0.968 + rng() * 0.028);
          side = 0.45;
        }

        petalPoint(_pp, u, v, openP);
        openPt.copy(_pp).applyMatrix4(roseMat);
        petalPoint(_pp, u, v, closedP);
        closedPt.copy(_pp).applyMatrix4(roseMat);

        petalNormal(_nrm, u, v, openP).applyMatrix3(nMat).normalize();
        const edge = shadeNormal(_nrm, 1.8);
        col.copy(cMid).lerp(cTip, 0.75).lerp(cRim, 0.22 + rng() * 0.22);
        // the inner whorls are packed tight, so they must stay dim or the
        // centre of the rose burns out to white
        const depthTone = 0.55 + 0.45 * (li / (layerCount - 1));
        col.multiplyScalar(2.6 * side * depthTone * (0.7 + edge.rim * 0.9) * (0.55 + 0.6 * edge.diffuse));

        sink.add(
          openPt,
          closedPt,
          col,
          1.5 + rng() * 1.1,
          start,
          dur,
          clamp(bloomStart + (rng() - 0.5) * 0.08, 0, 1),
          0.28,
          rng
        );
      }
    }
  }

  // soft petal rims on the outer whorl: 6 short arcs, slightly denser
  const rimArcCount = 6;
  const rimR = 0.12;
  const rimY = 0.18;
  for (let ai = 0; ai < rimArcCount; ai++) {
    const a0 = (ai / rimArcCount) * Math.PI * 2 + (rng() - 0.5) * 0.12;
    const arcLen = (Math.PI * 2) / 7.5; // about one petal long
    const nArc = Math.round(10 * quality);
    for (let i = 0; i < nArc; i++) {
      const frac = i / nArc;
      const ang = a0 + frac * arcLen + (rng() - 0.5) * 0.06;
      const r = rimR * (0.97 + rng() * 0.06);
      const y = rimY + (rng() - 0.5) * 0.02;
      openPt.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
      openPt.applyMatrix4(roseMat);
      closedPt.copy(openPt);
      col.copy(cTip).multiplyScalar(0.55 + rng() * 0.25);
      sink.add(openPt, closedPt, col, 0.7 + rng() * 0.3, start, dur, 0.15, 0.06, rng);
    }
  }

  // tight spiral core: the folded heart of the bud
  const coreCount = Math.round(70 * quality);
  for (let i = 0; i < coreCount; i++) {
    const t = i / coreCount;
    const ang = t * Math.PI * 8.5;
    const rad = 0.006 + t * 0.045;
    const h = 0.56 + t * 0.16 + Math.sin(ang * 1.7) * 0.008;
    openPt.set(Math.cos(ang) * rad, h, Math.sin(ang) * rad);
    openPt.applyMatrix4(roseMat);
    closedPt.copy(openPt);
    col.copy(cMid).lerp(cTip, 0.25 + t * 0.45).lerp(cRim, 0.12).multiplyScalar(0.2 + rng() * 0.12);
    sink.add(openPt, closedPt, col, 0.8 + rng() * 0.5, start, dur, 0.55, 0.1, rng);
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
  const cDark = new THREE.Color(palette[0]);
  const cMid = new THREE.Color(palette[1]);
  const cLight = new THREE.Color(palette[2]);
  const col = new THREE.Color();

  // build a leaf mesh: pointed oval from two curved triangles, subdivided
  const segs = 8;
  const geo = new THREE.PlaneGeometry(1.0, 0.45, segs, segs / 2);
  const posAttr = geo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    let x = posAttr.getX(i); // -0.5 to 0.5
    let y = posAttr.getY(i); // -0.225 to 0.225
    // pointed oval: scale width by (1 - |x|)^0.5
    const t = Math.abs(x) * 2; // 0 to 1
    const halfW = 0.5 * Math.pow(1 - t * t, 0.4);
    y = y * (halfW / 0.225);
    // bend along mid-vein (slight fold)
    const fold = 0.06 * Math.abs(y) * (0.3 + 0.7 * (x + 0.5));
    // store x for vein
    posAttr.setXYZ(i, x, y + fold, 0);
  }
  posAttr.needsUpdate = true;
  geo.computeVertexNormals();

  // scale by size (size is the scale factor)
  const scaleMat = new THREE.Matrix4().makeScale(size * 20, size * 20, 1);
  geo.applyMatrix4(scaleMat);

  // sample points
  const nSamples = Math.round(800 * quality);
  const pts = sampleGeometryPoints(geo, nSamples);

  // transform points by leaf matrix (origin, dir, roll)
  const m = leafMatrix(origin, dir, roll, 1);
  const back = rng() < 0.4;

  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i].clone().applyMatrix4(m);
    const lx = pts[i].x / (size * 20); // -0.5 to 0.5
    const ly = pts[i].y / (size * 20); // normalized
    const light = 0.7 + Math.random() * 0.3;
    col.copy(cDark).lerp(cMid, 0.3 + 0.4 * Math.abs(lx));
    col.lerp(cLight, 0.2 * Math.pow(Math.abs(ly), 2));
    col.lerp(cLight, 0.15 * (1 - Math.abs(lx)));
    let mult = light;
    if (back) mult *= 0.6;
    col.multiplyScalar(mult);
    sink.add(pt, pt, col, 0.95 + Math.random() * 0.45, start, dur, bloom, 0.07, rng);
  }

  // rim: slightly denser dots along the edge
  const nRim = Math.round(100 * quality);
  for (let i = 0; i < nRim; i++) {
    const theta = (i / nRim) * Math.PI * 2;
    // approximate rim of pointed oval
    const rx = 0.5 * Math.cos(theta);
    const ry = 0.5 * Math.sin(theta) * (1 - Math.abs(rx) * 0.6);
    const rimPt = new THREE.Vector3(rx * size * 20, ry * size * 20, 0).applyMatrix4(m);
    const rc = cDark.clone().lerp(cMid, 0.3 + Math.random() * 0.2);
    rc.multiplyScalar(back ? 0.6 : 0.8);
    sink.add(rimPt, rimPt, rc, 0.9 + Math.random() * 0.45, start, dur, bloom, 0.12, rng);
  }

  // mid-vein: a few dots along the centre
  const nVein = Math.round(20 * quality);
  for (let i = 0; i < nVein; i++) {
    const vx = -0.5 + (i / nVein);
    const veinPt = new THREE.Vector3(vx * size * 20, 0, 0).applyMatrix4(m);
    const vc = cLight.clone().multiplyScalar(back ? 0.8 : 1.1);
    sink.add(veinPt, veinPt, vc, 0.9 + Math.random() * 0.35, start, dur, bloom, 0.08, rng);
  }
}

/* ------------------------------------------------------------------ */
/* WRAPPING PAPER                                                      */
/* A cone of soft dots: 4 overlapping sheets, lightest along the rim   */
/* and the fold lines, dim overall so the roses stay the focus.        */
/* ------------------------------------------------------------------ */

function addWrapPaper(sink, cfg) {
  const { start, dur, rng, quality } = cfg;
  const col = new THREE.Color();
  const cPaper = new THREE.Color('#efe3d8'); // warm cream
  const cBlush = new THREE.Color('#f2d8de');

  // 3 sheets: each a curved quad strip from narrow ribbon to wide top edge
  for (let si = 0; si < 3; si++) {
    const sheetAngle = si * (Math.PI * 2 / 3) + (si === 2 ? 0.15 : 0); // 0, 120, 240 deg
    const heightOffset = si === 0 ? 0.0 : (si === 1 ? -0.12 : -0.06);
    const radiusOffset = si === 2 ? 0.05 : 0;
    const topY = 0.0 + heightOffset; // ~50% picture height
    const botY = -1.35;
    const rBot = 0.12 + radiusOffset;
    const rTop = 0.55 + radiusOffset;

    // build a plane geometry (12 x 8 segments) and bend into a cone segment
    const segsX = 12;
    const segsY = 8;
    const geo = new THREE.PlaneGeometry(1.0, 1.0, segsX, segsY);

    // bend: map plane (u,v) to cone segment
    const posAttr = geo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const u = posAttr.getX(i); // -0.5 to 0.5 (angular)
      const v = posAttr.getY(i); // -0.5 to 0.5 (vertical, -0.5=bottom)
      // angular span of this sheet: ~60 degrees (1.05 rad)
      const span = 1.05;
      const phi = sheetAngle + u * span;
      // vertical: v=-0.5 -> bottom, v=0.5 -> top
      const frac = v + 0.5; // 0 to 1
      const y = botY + frac * (topY - botY);
      const r = rBot + frac * (rTop - rBot);
      // slight outward curve at top (curl away from stems)
      const curl = frac * frac * 0.08;
      const rr = r + curl;
      posAttr.setXYZ(i, Math.cos(phi) * rr, y, Math.sin(phi) * rr);
    }
    posAttr.needsUpdate = true;
    geo.computeVertexNormals();

    // sample points on the surface
    const nSamples = Math.round(800 * quality);
    const pts = sampleGeometryPoints(geo, nSamples);

    // draw dots
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const frac = (pt.y - botY) / (topY - botY);
      col.copy(cPaper).lerp(cBlush, 0.2 + Math.random() * 0.3);
      // gradient: brighter near top, darker near ribbon
      col.multiplyScalar(0.5 + 0.1 * frac + Math.random() * 0.05);
      // top rim slightly brighter
      if (frac > 0.92) col.multiplyScalar(1.15);
      sink.add(pt, pt, col, 1.2 + Math.random() * 0.3, start, dur, 0, 0.06, rng);
    }

    // creases: 2 per sheet, slightly denser narrow bands
    for (let ci = 0; ci < 2; ci++) {
      const creasePhi = sheetAngle + (ci === 0 ? -0.3 : 0.3);
      const nCrease = Math.round(20 * quality);
      for (let i = 0; i < nCrease; i++) {
        const frac = i / nCrease;
        const y = topY - frac * (topY - botY) * 0.9;
        const r = rBot + frac * (rTop - rBot);
        const p = new THREE.Vector3(Math.cos(creasePhi) * r, y, Math.sin(creasePhi) * r);
        const cc = new THREE.Color('#ddd0c8');
        cc.multiplyScalar(0.3 + (1 - frac) * 0.05);
        sink.add(p, p, cc, 0.8 + Math.random() * 0.2, start, dur, 0, 0.05, rng);
      }
    }
  }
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
  { p: [0.0, 1.02, 0.2], s: 0.66, az: 0.4, tint: 'deepRed' }, // central, big, deep red
  { p: [-0.62, 0.84, 0.26], s: 0.53, az: -0.72, tint: 'cream' }, // front-left, white
  { p: [0.64, 0.86, 0.22], s: 0.53, az: 0.92, tint: 'pink' }, // front-right, pink
  { p: [-0.5, 0.62, -0.28], s: 0.47, az: -2.0, tint: 'gold' }, // back-left, yellow
  { p: [0.52, 0.64, -0.26], s: 0.47, az: 1.85, tint: 'palePink' }, // back-right, paler pink
];

/** Direction each flower head faces: mostly at the viewer, tilted outward. */
function flowerAxis(f) {
  return new THREE.Vector3(f.p[0] * 0.3, 0.78, f.p[2] * 0.3 + 0.95).normalize();
}

const LEAF_PALETTE = ['#6aaa4e', '#a0ee60', '#f0ffa0'];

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
  });


  // 2b. wrapping paper around the stems, before the roses bloom
  addWrapPaper(sink, { start: 0.0, dur: 0.2, rng, quality });

  // 2c. six leaves on the outer edge of the wrap, half above the rim
  for (let li = 0; li < 6; li++) {
    const a = (li / 6) * Math.PI * 2 + 0.2 + rng() * 0.15;
    const r = 0.62 + rng() * 0.05; // outer edge of wrap
    const y = 0.3 + rng() * 0.08; // above the rim, at flower level
    const origin = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    // point out and slightly down (15-25 degrees)
    const angleDown = (15 + rng() * 10) * Math.PI / 180;
    const dir = new THREE.Vector3(Math.cos(a) * Math.cos(angleDown), -Math.sin(angleDown), Math.sin(a) * Math.cos(angleDown)).normalize();
    // short stalk
    const stalkN = Math.round(6 * quality);
    for (let si = 0; si < stalkN; si++) {
      const sy = y - (si / stalkN) * 0.12;
      const sr = r * (1 - si / stalkN * 0.15);
      const sp = new THREE.Vector3(Math.cos(a) * sr, sy, Math.sin(a) * sr);
      const sc = new THREE.Color('#3aaa3a').multiplyScalar(0.7 + rng() * 0.3);
      sink.add(sp, sp, sc, 0.7 + rng() * 0.3, 0.15 + rng() * 0.05, 0.2, 0, 0.06, rng);
    }
    addLeaf(sink, {
      origin,
      dir,
      roll: (rng() - 0.5) * 0.2,
      size: 0.28 + rng() * 0.01, // 5.6 units long, 2.7 units wide
      start: 0.18 + li * 0.02,
      dur: 0.22,
      rng,
      quality: quality * 0.95,
      palette: LEAF_PALETTE,
      bloom: 0,
    });
  }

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
