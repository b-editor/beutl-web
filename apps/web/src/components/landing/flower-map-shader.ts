/**
 * The shader of the relief map, ported from the SKSL effect in the Beutl project.
 * What differs is where the data comes from (one texture per measurement, with
 * mipmaps for the normals) and that the camera and the date are uniforms, because
 * here the reader moves them.
 */
export const FLOWER_MAP_FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform vec3 uCamera;
uniform vec3 uTarget;
uniform float uFit;    // widens the view of a tall window
uniform float uDay;    // days since March 1
uniform float uTop;    // the height of 3,800 m on the map
uniform float uSun;    // where the sun stands
uniform sampler2D uHeight;
uniform sampler2D uBloomDay;
uniform sampler2D uCityLights;
uniform sampler2D uNormalX;
uniform sampler2D uNormalY;
out vec4 color;

const vec2 MAP = vec2(5380.0, 2040.0);   // one unit is 500 m
const float FOC = 1.62;

float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Row 0 is height, bloom day and city lights, row 1 the surface normal. The normals were
// measured at the original height, so they are tilted again when it changes.
vec3 data(vec2 p, float row) {
  vec2 u = clamp(p, vec2(1.0), MAP - 1.0) / MAP;
  if (row < 0.5) return vec3(textureLod(uHeight, u, 0.0).r, textureLod(uBloomDay, u, 0.0).r, textureLod(uCityLights, u, 0.0).r);
  vec2 n = vec2(texture(uNormalX, u).r, texture(uNormalY, u).r) * 2.0 - 1.0;
  n = n / sqrt(max(0.02, 1.0 - dot(n, n))) * uTop / 45.6;
  n /= sqrt(1.0 + dot(n, n));
  return vec3(n * 0.5 + 0.5, 0.45);
}
float height(vec2 p) { float h = data(p, 0.0).r; h = max(0.0, (h - 0.03) / 0.97); return h * h * uTop; }

vec3 sky(vec3 rd) {
  float g = abs(rd.z + 0.02);
  return mix(vec3(0.24, 0.078, 0.092), vec3(0.006, 0.007, 0.018), 1.0 - exp(-g * 24.0)) + vec3(0.016, 0.007, 0.017) * exp(-g * 5.0);
}

vec4 shade(vec2 fc) {
  vec2 uv = (fc - 0.5 * uResolution) / (0.5 * uResolution.y) * uFit;
  vec3 ro = uCamera, ta = uTarget;
  vec3 f = normalize(ta - ro), r = normalize(cross(f, vec3(0, 0, 1))), up = cross(r, f);
  r = -r;                                             // across grows towards the Pacific: a left-handed map
  vec3 rd = normalize(f * FOC + r * uv.x - up * uv.y);
  float day = uDay;
  vec3 haze = sky(rd);
  vec3 col = sky(rd);
  if (rd.z < -0.005) {
    float a = (uTop - ro.z) / rd.z, b = -ro.z / rd.z, t = max(a, 0.0), dt = (b - t) / 44.0;
    bool hit = false;
    for (int i = 0; i < 44; i++) { vec3 p = ro + rd * t; if (p.z < height(p.xy)) { hit = true; break; } t += dt; }
    if (hit) { float lo = t - dt, hi = t; for (int i = 0; i < 6; i++) { float m = (lo + hi) * 0.5; vec3 p = ro + rd * m; if (p.z < height(p.xy)) hi = m; else lo = m; } t = hi; } else t = b;
    vec2 p = (ro + rd * t).xy;
    vec2 e = abs(p - MAP * 0.5) - MAP * 0.5; float inside = smoothstep(0.0, -160.0, max(e.x, e.y));
    vec3 d = data(p, 0.0), n = data(p, 1.0);
    vec3 N = vec3(n.xy * 2.0 - 1.0, 0.0); N.z = sqrt(max(0.02, 1.0 - dot(N.xy, N.xy)));
    float lam = max(0.0, dot(N, normalize(vec3(0.26, uSun, 0.54))));
    float seaLam = mix(0.54, lam, inside);
    float px = t / (540.0 * FOC);                     // map units per pixel
    float fine = clamp(1.4 - px * 0.55, 0.0, 1.0);
    // open sea, with the real sea floor faintly under it
    vec3 sea = vec3(0.0065, 0.0115, 0.024) * (0.30 + 1.9 * seaLam * seaLam) + vec3(0.010, 0.012, 0.026) * pow(1.0 + rd.z, 4.0);
    // land before the flowers: a blue winter
    float hm = d.r; float hgt = max(0.0, (hm - 0.03) / 0.97); hgt *= hgt;
    float land = smoothstep(0.022, 0.050, hm) * step(0.05, n.b);
    float shade = 0.04 + 1.95 * lam * lam * lam;
    vec3 g = mix(vec3(0.020, 0.030, 0.052), vec3(0.012, 0.022, 0.030), n.b) * (0.5 + 1.6 * shade);
    float snow = smoothstep(0.34, 0.48, hgt + 0.05 * noise(p * 0.21));
    g = mix(g, vec3(0.62, 0.66, 0.78) * (0.08 + 1.15 * shade), snow * 0.92);
    // flowers
    float bd = 10.0 + d.g * 70.0;
    float age = day - bd;
    float sp = hash(floor(p * 1.35)), sq = noise(p * 0.47);
    float open = smoothstep(-0.6, 1.4, age + (sp - 0.5) * 1.8 * fine) * (1.0 - snow);
    vec3 petal = mix(vec3(0.62, 0.115, 0.235), vec3(1.0, 0.50, 0.60), clamp(0.5 + (sp - 0.5) * 0.9 * fine + (sq - 0.5) * 0.7, 0.0, 1.0));
    g = mix(g, petal * (0.055 + 1.25 * shade), open * 0.94);
    float edge = exp(-pow((age - 0.7) / 1.15, 2.0)) * (1.0 - snow);
    g += vec3(1.0, 0.40, 0.50) * edge * (0.40 + 1.1 * sp * sp * fine);
    // towns stay lit
    float lit = smoothstep(0.10, 1.0, d.b); float g1 = hash(floor(p * 1.9) + 3.0), g2 = noise(p * 0.21 + 9.0);
    float spark = mix(0.30, pow(g1, 16.0) * 9.0 * (0.25 + 1.3 * g2), fine);
    g += mix(vec3(1.0, 0.40, 0.11), vec3(1.0, 0.78, 0.50), lit) * lit * (0.07 + 0.16 * g2 * g2 + spark) * 0.95;
    col = mix(sea, g, land * inside);
    // flowers on the shore throw a little light on the water
    float near = smoothstep(0.0, 0.03, hm) * (1.0 - land); col += vec3(0.10, 0.035, 0.055) * near * smoothstep(0.0, 2.0, age) * inside;
    float fog = 1.0 - exp(-pow(t / mix(3600.0, 9000.0, smoothstep(900.0, 1900.0, ro.z)), 2.2));
    col = mix(col, haze, clamp(fog, 0.0, 1.0));
  }
  vec2 vg = (fc / uResolution) * 2.0 - 1.0; col *= 1.0 - 0.30 * dot(vg, vg) * 0.5;
  return vec4(vec3(col), 1.0);
}

void main() {
  vec3 c = max(shade(vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y)).rgb, 0.0);
  c = c / (1.0 + max(max(c.r, max(c.g, c.b)) - 1.0, 0.0));
  c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  color = vec4(c, 1.0);
}
`;

export const FLOWER_MAP_VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;
