// GLSL for the bouquet particles, the background stars and the sparkle bursts.

export const bouquetVertex = /* glsl */ `
  attribute vec3 aClosed;
  attribute vec3 aScatter;
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aStart;
  attribute float aDur;
  attribute float aBloomStart;
  attribute float aSeed;
  attribute float aTwinkle;

  uniform float uTime;
  uniform float uAssemble;
  uniform float uBloom;
  uniform float uPointScale;
  uniform float uSway;

  varying vec3 vColor;
  varying float vGlow;

  void main() {
    // Assembly: 0 = scattered dust, 1 = in place.
    float ap = clamp((uAssemble - aStart) / max(aDur, 0.0001), 0.0, 1.0);
    float ease = ap * ap * (3.0 - 2.0 * ap);

    // Bloom: closed bud -> open flower, staggered per petal.
    float bl = clamp((uBloom - aBloomStart) / 0.8, 0.0, 1.0);
    bl = bl * bl * (3.0 - 2.0 * bl);
    vec3 tgt = mix(aClosed, position, bl);

    vec3 pos = mix(aScatter, tgt, ease);

    // Swirl while flying in.
    float fly = sin(3.14159265 * ease);
    float ang = fly * (1.1 + aSeed * 2.6);
    vec3 rel = pos - tgt;
    float c = cos(ang);
    float s = sin(ang);
    pos = tgt + vec3(rel.x * c - rel.z * s, rel.y * (1.0 + fly * 0.3), rel.x * s + rel.z * c);

    // Idle breathing so the finished bouquet never looks frozen. Higher points
    // move more, so leaf tips and flower heads sway and the stems stay still.
    float t = uTime;
    float flex = 0.35 + 0.75 * smoothstep(-1.1, 1.5, pos.y);
    pos.x += sin(t * 0.75 + aSeed * 14.0 + pos.y * 2.2) * 0.009 * uSway * flex;
    pos.y += sin(t * 0.61 + aSeed * 8.0 + pos.x * 2.0) * 0.007 * uSway * flex;
    pos.z += cos(t * 0.68 + aSeed * 11.0 + pos.y * 1.7) * 0.009 * uSway * flex;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    float twinkle = 1.0 + 0.5 * sin(t * (1.1 + aSeed * 2.6) + aSeed * 43.0) * aTwinkle;
    // faint before the assembly starts, so the opening frame is a dust cloud
    // rather than an empty screen
    vGlow = (0.38 + 0.62 * smoothstep(0.0, 0.18, ap)) * twinkle;
    vColor = aColor;

    gl_PointSize = clamp(aSize * uPointScale / max(0.05, -mv.z), 1.0, 64.0);
  }
`;

export const bouquetFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vGlow;

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    if (d > 0.5) discard;

    float halo = smoothstep(0.5, 0.0, d);
    halo *= halo;
    float core = smoothstep(0.22, 0.0, d);

    // tight core, low alpha: thousands of sprites must not wash out to white
    vec3 col = vColor * (0.55 + 0.9 * core);
    gl_FragColor = vec4(col * vGlow, halo * vGlow * 0.34);
  }
`;

export const starVertex = /* glsl */ `
  attribute float aSize;
  attribute float aSeed;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uPointScale;
  uniform float uWrap;
  uniform float uDrift;

  varying vec3 vColor;
  varying float vGlow;

  void main() {
    vec3 pos = position;
    float span = uWrap * 0.5;
    pos.y = mod(pos.y + uTime * (0.012 + aSeed * 0.02) * uDrift + span, uWrap) - span;
    pos.x += sin(uTime * 0.16 + aSeed * 9.0) * 0.16;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    float pulse = 0.5 + 0.5 * sin(uTime * (0.7 + aSeed * 1.9) + aSeed * 33.0);
    vGlow = 0.35 + 0.65 * pulse * pulse;
    vColor = aColor;
    gl_PointSize = clamp(aSize * uPointScale / max(0.05, -mv.z), 1.0, 20.0);
  }
`;

export const starFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vGlow;

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.0, d);
    a *= a;
    gl_FragColor = vec4(vColor * vGlow * (0.6 + a), a * vGlow);
  }
`;

export const sparkVertex = /* glsl */ `
  attribute vec3 aOrigin;
  attribute vec3 aDir;
  attribute vec3 aColor;
  attribute float aStart;
  attribute float aLife;
  attribute float aSize;
  attribute float aSeed;

  uniform float uTime;
  uniform float uPointScale;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float age = (uTime - aStart) / aLife;
    if (age < 0.0 || age > 1.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      vColor = aColor;
      return;
    }

    float e = pow(age, 0.55);
    vec3 pos = aOrigin + aDir * e;
    pos.y += sin(age * 6.2831 + aSeed * 12.0) * 0.05 * age;
    pos.y -= age * age * 0.28;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    float fade = 1.0 - age;
    vAlpha = fade * fade * (0.65 + 0.35 * sin(age * 34.0 + aSeed * 21.0));
    vColor = aColor;
    gl_PointSize = clamp(aSize * uPointScale * (0.4 + 0.6 * fade) / max(0.05, -mv.z), 1.0, 40.0);
  }
`;

export const sparkFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.0, d);
    a *= a * a;
    float core = smoothstep(0.2, 0.0, d);
    gl_FragColor = vec4(vColor * (1.0 + 1.6 * core) * a * vAlpha, a * vAlpha);
  }
`;
