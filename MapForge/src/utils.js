(function (MF) {
  'use strict';

  MF.WORLD_W = 1200;
  MF.WORLD_H = 800;
  MF.GRID_W = 150;
  MF.GRID_H = 100;

  // Scale canvas dimensions proportionally to real-world km (2.5 km = 1200px)
  // so walls, roads, rivers, and buildings stay the exact same real-world size!
  MF.setWorldDimensions = function (kmX, kmY) {
    const pxPerKm = 480; // 2.5 km -> 1200px, 1000 km -> 480,000px
    MF.WORLD_W = Math.round(Math.max(240, kmX * pxPerKm));
    MF.WORLD_H = Math.round(Math.max(240, kmY * pxPerKm));
  };
  MF.SEA_LEVEL = 0.50;
  MF.MAX_ELEV_M = 10000; // +-10,000 m range (0.0 = -10,000m, 0.5 = 0m, 1.0 = +10,000m)

  // Convert normalized height (0..1) to real-world meters
  MF.heightToMeters = function (h) {
    return Math.round((h - MF.SEA_LEVEL) * (MF.MAX_ELEV_M * 2));
  };

  // Scale factor so walls, rivers, roads, and buildings stay real-world sized on macro maps
  // On Village/Town/City (<= 2.5 km) returns 1.0. On larger maps scales proportionally down.
  MF.getFeatureScale = function (state) {
    const kmX = (state && state.sizeKm && state.sizeKm.x) ? state.sizeKm.x : 2.5;
    if (kmX <= 2.5) return 1.0;
    return MF.clamp(2.5 / kmX, 0.002, 1.0);
  };

  // Deterministic PRNG (Mulberry32)
  MF.mulberry32 = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  MF.hash2 = function (x, y, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    h = (h ^ (h >>> 13)) | 0;
    h = Math.imul(h, 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  MF.valueNoise2 = function (x, y, seed) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = MF.hash2(xi, yi, seed);
    const b = MF.hash2(xi + 1, yi, seed);
    const c = MF.hash2(xi, yi + 1, seed);
    const d = MF.hash2(xi + 1, yi + 1, seed);
    return (a + (b - a) * u) + ((c - a) + (a - b - c + d) * u) * v;
  };

  MF.fbm2 = function (x, y, seed, octaves = 4) {
    let value = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      value += amp * MF.valueNoise2(x * freq, y * freq, seed + i * 101);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return value / norm;
  };

  MF.clamp = function (v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  };

  MF.lerp = function (a, b, t) {
    return a + (b - a) * t;
  };

  // Non-linear land stops so 0m-2500m hills show rich color variation instead of staying all green
  const RAMP = [
    { h: 0.00,  r: 18,  g: 46,  b: 82  }, // abyssal navy (-10,000m)
    { h: 0.30,  r: 36,  g: 86,  b: 132 }, // deep ocean blue (-4,000m)
    { h: 0.495, r: 78,  g: 148, b: 174 }, // shallow coastal teal
    { h: 0.50,  r: 134, g: 176, b: 122 }, // sea-level sage green (0m)
    { h: 0.52,  r: 168, g: 192, b: 118 }, // warm meadow (+400m)
    { h: 0.56,  r: 214, g: 186, b: 124 }, // warm ochre (+1,200m)
    { h: 0.625, r: 192, g: 126, b: 96  }, // terracotta ridge (+2,500m)
    { h: 0.75,  r: 164, g: 142, b: 148 }, // alpine slate (+5,000m)
    { h: 1.00,  r: 244, g: 242, b: 238 }, // snow peak (+10,000m)
  ];

  MF.heightToRGB = function (h) {
    const ch = MF.clamp(h, 0, 1);
    for (let i = 0; i < RAMP.length - 1; i++) {
      const a = RAMP[i];
      const b = RAMP[i + 1];
      if (ch >= a.h && ch <= b.h) {
        const t = (ch - a.h) / (b.h - a.h || 1);
        return [
          Math.round(MF.lerp(a.r, b.r, t)),
          Math.round(MF.lerp(a.g, b.g, t)),
          Math.round(MF.lerp(a.b, b.b, t)),
        ];
      }
    }
    const last = RAMP[RAMP.length - 1];
    return [last.r, last.g, last.b];
  };

  // Sample heightmap with bilinear interpolation at world coords (wx, wy)
  MF.sampleHeight = function (hm, wx, wy) {
    const gx = MF.clamp((wx / MF.WORLD_W) * (MF.GRID_W - 1), 0, MF.GRID_W - 1);
    const gy = MF.clamp((wy / MF.WORLD_H) * (MF.GRID_H - 1), 0, MF.GRID_H - 1);
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(x0 + 1, MF.GRID_W - 1);
    const y1 = Math.min(y0 + 1, MF.GRID_H - 1);
    const tx = gx - x0;
    const ty = gy - y0;
    const h00 = hm[y0 * MF.GRID_W + x0];
    const h10 = hm[y0 * MF.GRID_W + x1];
    const h01 = hm[y1 * MF.GRID_W + x0];
    const h11 = hm[y1 * MF.GRID_W + x1];
    return MF.lerp(MF.lerp(h00, h10, tx), MF.lerp(h01, h11, tx), ty);
  };

  MF.sampleSlope = function (hm, wx, wy) {
    const d = 10;
    const hx1 = MF.sampleHeight(hm, wx + d, wy);
    const hx0 = MF.sampleHeight(hm, wx - d, wy);
    const hy1 = MF.sampleHeight(hm, wx, wy + d);
    const hy0 = MF.sampleHeight(hm, wx, wy - d);
    const dx = (hx1 - hx0) / (2 * d);
    const dy = (hy1 - hy0) / (2 * d);
    return Math.sqrt(dx * dx + dy * dy);
  };

  // Geometry helpers
  MF.dist = function (a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  };

  MF.distToSegment = function (p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = MF.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };

  MF.distToPolyline = function (p, pts, closed = false) {
    if (!pts || pts.length === 0) return Infinity;
    if (pts.length === 1) return MF.dist(p, pts[0]);
    let min = Infinity;
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const d = MF.distToSegment(p, a, b);
      if (d < min) min = d;
    }
    return min;
  };

  MF.segmentIntersect = function (a, b, c, d) {
    const s1x = b.x - a.x, s1y = b.y - a.y;
    const s2x = d.x - c.x, s2y = d.y - c.y;
    const denom = -s2x * s1y + s1x * s2y;
    if (Math.abs(denom) < 1e-6) return null;
    const s = (-s1y * (a.x - c.x) + s1x * (a.y - c.y)) / denom;
    const t = (s2x * (a.y - c.y) - s2y * (a.x - c.x)) / denom;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) {
      return {
        x: a.x + t * s1x,
        y: a.y + t * s1y,
        t,
        s,
        angle: Math.atan2(s1y, s1x),
      };
    }
    return null;
  };

  MF.pointInPolygon = function (p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > p.y) !== (yj > p.y)) &&
        (p.x < (xj - xi) * (p.y - yi) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  };

  MF.polygonBounds = function (poly) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
  };

  // Chaikin smoothing for organic freehand ink strokes
  MF.smoothPolyline = function (pts, iterations = 2, closed = false) {
    let curr = pts.map((p) => ({ x: p.x, y: p.y }));
    if (curr.length < 3) return curr;
    for (let it = 0; it < iterations; it++) {
      const next = [];
      if (!closed) next.push({ x: curr[0].x, y: curr[0].y });
      const n = closed ? curr.length : curr.length - 1;
      for (let i = 0; i < n; i++) {
        const a = curr[i];
        const b = curr[(i + 1) % curr.length];
        next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
        next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      }
      if (!closed) next.push({ x: curr[curr.length - 1].x, y: curr[curr.length - 1].y });
      curr = next;
    }
    return curr;
  };

  // Simplify closely-spaced points from freehand drag
  MF.simplifyStroke = function (pts, minStep = 8) {
    if (pts.length <= 2) return pts.slice();
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      if (MF.dist(out[out.length - 1], pts[i]) >= minStep) {
        out.push(pts[i]);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  };

  // Unique ID helper
  let _id = 1;
  MF.uid = function (prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${(_id++).toString(36)}`;
  };
})((window.MapForge = window.MapForge || {}));
