(function (MF) {
  'use strict';

  // 4-Level Sparse Quadtree Terrain
  // Level 0: 1x1 chunk (64x64)
  // Level 1: 2x2 chunks (each 64x64)
  // Level 2: 4x4 chunks (each 64x64)
  // Level 3: 8x8 chunks (each 64x64)
  MF.QT_RES = 64;
  MF.QT_MAX_LEVEL = 12;

  MF.createQuadtree = function () {
    const levels = [];
    for (let i = 0; i <= MF.QT_MAX_LEVEL; i++) levels.push(new Map());
    const qt = { levels };
    // Initialize Level 0 root chunk just above sea level (0.505 = +100 m)
    const root = new Float32Array(MF.QT_RES * MF.QT_RES);
    root.fill(0.505);
    qt.levels[0].set('0,0', root);
    return qt;
  };

  function getOrCreateChunk(qt, level, cx, cy) {
    const key = `${cx},${cy}`;
    let arr = qt.levels[level].get(key);
    if (!arr) {
      arr = new Float32Array(MF.QT_RES * MF.QT_RES);
      qt.levels[level].set(key, arr);
    }
    return arr;
  }

  function sampleLevel(qt, level, wx, wy) {
    const map = qt.levels[level];
    if (!map || map.size === 0) return 0;
    const gridCount = 1 << level; // 1, 2, 4, 8
    const cw = MF.WORLD_W / gridCount;
    const ch = MF.WORLD_H / gridCount;
    const cx = MF.clamp(Math.floor(wx / cw), 0, gridCount - 1);
    const cy = MF.clamp(Math.floor(wy / ch), 0, gridCount - 1);
    const arr = map.get(`${cx},${cy}`);
    if (!arr) return 0;

    const u = MF.clamp((wx - cx * cw) / cw, 0, 1) * (MF.QT_RES - 1);
    const v = MF.clamp((wy - cy * ch) / ch, 0, 1) * (MF.QT_RES - 1);
    const x0 = Math.floor(u), y0 = Math.floor(v);
    const x1 = Math.min(x0 + 1, MF.QT_RES - 1);
    const y1 = Math.min(y0 + 1, MF.QT_RES - 1);
    const tx = u - x0, ty = v - y0;

    const d00 = arr[y0 * MF.QT_RES + x0];
    const d10 = arr[y0 * MF.QT_RES + x1];
    const d01 = arr[y1 * MF.QT_RES + x0];
    const d11 = arr[y1 * MF.QT_RES + x1];
    return MF.lerp(MF.lerp(d00, d10, tx), MF.lerp(d01, d11, tx), ty);
  }

  // Sum only active levels that contain chunks
  MF.sampleQT = function (qt, wx, wy) {
    if (!qt) return 0.36;
    let h = 0;
    for (let lv = 0; lv < qt.levels.length; lv++) {
      if (qt.levels[lv].size > 0) {
        h += sampleLevel(qt, lv, wx, wy);
      }
    }
    return MF.clamp(h, 0.0, 1.0);
  };

  function paintLevel(qt, level, wx, wy, radius, delta, smooth) {
    const gridCount = 1 << level;
    const cw = MF.WORLD_W / gridCount;
    const ch = MF.WORLD_H / gridCount;
    const pad = cw / (MF.QT_RES - 1);
    const minCX = MF.clamp(Math.floor((wx - radius - pad) / cw), 0, gridCount - 1);
    const maxCX = MF.clamp(Math.floor((wx + radius + pad) / cw), 0, gridCount - 1);
    const minCY = MF.clamp(Math.floor((wy - radius - pad) / ch), 0, gridCount - 1);
    const maxCY = MF.clamp(Math.floor((wy + radius + pad) / ch), 0, gridCount - 1);

    for (let cy = minCY; cy <= maxCY; cy++) {
      for (let cx = minCX; cx <= maxCX; cx++) {
        const arr = getOrCreateChunk(qt, level, cx, cy);
        const copy = smooth ? arr.slice() : null;
        const stepX = cw / (MF.QT_RES - 1);
        const stepY = ch / (MF.QT_RES - 1);
        for (let py = 0; py < MF.QT_RES; py++) {
          const sy = cy * ch + py * stepY;
          for (let px = 0; px < MF.QT_RES; px++) {
            const sx = cx * cw + px * stepX;
            const d = Math.hypot(sx - wx, sy - wy);
            if (d > radius) continue;
            const t = 1 - d / radius;
            const falloff = t * t * (3 - 2 * t);
            const idx = py * MF.QT_RES + px;
            if (smooth) {
              // Cross-chunk seamless smoothing using true world neighbors
              let sum = 0, cnt = 0;
              for (let oy = -2; oy <= 2; oy++) {
                for (let ox = -2; ox <= 2; ox++) {
                  sum += sampleLevel(qt, level, sx + ox * stepX, sy + oy * stepY);
                  cnt++;
                }
              }
              arr[idx] = MF.lerp(copy[idx], sum / cnt, falloff * 0.28);
            } else {
              const next = arr[idx] + delta * falloff;
              arr[idx] = level === 0 ? MF.clamp(next, 0.0, 1.0) : MF.clamp(next, -0.85, 0.85);
            }
          }
        }
      }
    }
  }

  // Dynamic Quadtree painting & cascading smoothing
  MF.paintQT = function (qt, wx, wy, radius, delta, smooth) {
    const targetLv = MF.clamp(Math.round(Math.log2(MF.WORLD_W / Math.max(1, radius * 4))), 0, MF.QT_MAX_LEVEL);

    if (!smooth) {
      paintLevel(qt, targetLv, wx, wy, radius, delta, false);
      return;
    }

    // 1. Aggressively smooth the active level (and 1 level coarser if zoomed in)
    paintLevel(qt, targetLv, wx, wy, radius, 0, true);
    if (targetLv > 0) {
      paintLevel(qt, targetLv - 1, wx, wy, radius, 0, true);
    }

    // 2. When smoothing at coarser zoom, aggressively fade out finer detail levels (> targetLv) inside the brush
    for (let lv = targetLv + 1; lv <= MF.QT_MAX_LEVEL; lv++) {
      const map = qt.levels[lv];
      if (!map || map.size === 0) continue;
      const gridCount = 1 << lv;
      const cw = MF.WORLD_W / gridCount;
      const ch = MF.WORLD_H / gridCount;
      const pad = cw / (MF.QT_RES - 1);
      const minCX = MF.clamp(Math.floor((wx - radius - pad) / cw), 0, gridCount - 1);
      const maxCX = MF.clamp(Math.floor((wx + radius + pad) / cw), 0, gridCount - 1);
      const minCY = MF.clamp(Math.floor((wy - radius - pad) / ch), 0, gridCount - 1);
      const maxCY = MF.clamp(Math.floor((wy + radius + pad) / ch), 0, gridCount - 1);

      for (let cy = minCY; cy <= maxCY; cy++) {
        for (let cx = minCX; cx <= maxCX; cx++) {
          const arr = map.get(`${cx},${cy}`);
          if (!arr) continue;
          const stepX = cw / (MF.QT_RES - 1);
          const stepY = ch / (MF.QT_RES - 1);
          for (let py = 0; py < MF.QT_RES; py++) {
            const sy = cy * ch + py * stepY;
            for (let px = 0; px < MF.QT_RES; px++) {
              const sx = cx * cw + px * stepX;
              const d = Math.hypot(sx - wx, sy - wy);
              if (d > radius) continue;
              const t = 1 - d / radius;
              const falloff = t * t * (3 - 2 * t);
              arr[py * MF.QT_RES + px] *= (1 - falloff * 0.25);
            }
          }
        }
      }
    }
  };

  // Sample 6 realistic Earth biome noise functions in [-1, +1]
  MF.sampleBiomeNoise = function (mode, wx, wy, freq, seed) {
    const x = wx * freq;
    const y = wy * freq;
    if (mode === 'mountains') {
      // Ridged Multifractal
      let sum = 0, amp = 0.5, f = 1, norm = 0;
      for (let i = 0; i < 4; i++) {
        const n = MF.valueNoise2(x * f, y * f, seed + i * 73) * 2 - 1;
        const r = 1 - Math.abs(n);
        sum += (r * r) * amp;
        norm += amp;
        amp *= 0.5;
        f *= 2.05;
      }
      return (sum / norm) * 2 - 0.85;
    }
    if (mode === 'valleys') {
      // Domain-Warped FBM
      const wx2 = MF.fbm2(x * 0.7, y * 0.7, seed + 19, 3) * 2.2;
      const wy2 = MF.fbm2(x * 0.7 + 5.2, y * 0.7 + 1.3, seed + 53, 3) * 2.2;
      return MF.fbm2(x + wx2, y + wy2, seed + 101, 4) * 2 - 1;
    }
    if (mode === 'delta') {
      // Branching River Delta channels (inverted sharp creases)
      let ch = 0, amp = 0.6, f = 1, norm = 0;
      for (let i = 0; i < 3; i++) {
        const n = MF.valueNoise2(x * f, y * f, seed + i * 41) * 2 - 1;
        const trench = Math.pow(1 - Math.abs(n), 3.0);
        ch += trench * amp;
        norm += amp;
        amp *= 0.5;
        f *= 2.2;
      }
      return -(ch / norm) * 1.4 + 0.15;
    }
    if (mode === 'mesa') {
      // Flat-topped terraced plateaus
      const base = MF.fbm2(x * 0.8, y * 0.8, seed + 37, 4);
      const steps = 4;
      const s = base * steps;
      const fl = Math.floor(s);
      const fr = s - fl;
      const sharp = fr < 0.7 ? 0 : MF.clamp((fr - 0.7) / 0.3, 0, 1);
      return ((fl + sharp) / steps) * 2 - 1;
    }
    if (mode === 'karst') {
      // Billow limestone domes
      let sum = 0, amp = 0.5, f = 1, norm = 0;
      for (let i = 0; i < 4; i++) {
        const n = MF.valueNoise2(x * f, y * f, seed + i * 67) * 2 - 1;
        sum += Math.abs(n) * amp;
        norm += amp;
        amp *= 0.5;
        f *= 2.0;
      }
      return (sum / norm) * 2 - 0.8;
    }
    if (mode === 'wavy') {
      // Ultra-smooth, broad, low-frequency coastal sandbank & beach swells (no stripes)
      const n1 = MF.fbm2(x * 0.35, y * 0.35, seed + 29, 2);
      const n2 = MF.fbm2(x * 0.7 + n1 * 0.6, y * 0.7 - n1 * 0.6, seed + 83, 2);
      return (n2 - 0.5) * 1.4;
    }
    // Default: 'hills' (FBM)
    return MF.fbm2(x, y, seed + 11, 4) * 2 - 1;
  };

  // Spray spatially coherent biome noise into the active Quadtree level
  MF.paintNoiseQT = function (qt, wx, wy, radius, strength, mode, detailScale, seed) {
    const targetLv = MF.clamp(Math.round(Math.log2(MF.WORLD_W / Math.max(1, radius * 4))), 0, MF.QT_MAX_LEVEL);
    const gridCount = 1 << targetLv;
    const cw = MF.WORLD_W / gridCount;
    const ch = MF.WORLD_H / gridCount;
    const pad = cw / (MF.QT_RES - 1);
    const minCX = MF.clamp(Math.floor((wx - radius - pad) / cw), 0, gridCount - 1);
    const maxCX = MF.clamp(Math.floor((wx + radius + pad) / cw), 0, gridCount - 1);
    const minCY = MF.clamp(Math.floor((wy - radius - pad) / ch), 0, gridCount - 1);
    const maxCY = MF.clamp(Math.floor((wy + radius + pad) / ch), 0, gridCount - 1);

    // Frequency proportional to brush radius so detail matches the zoom level
    const freq = (2.8 * detailScale) / Math.max(1, radius);

    for (let cy = minCY; cy <= maxCY; cy++) {
      for (let cx = minCX; cx <= maxCX; cx++) {
        const arr = getOrCreateChunk(qt, targetLv, cx, cy);
        const stepX = cw / (MF.QT_RES - 1);
        const stepY = ch / (MF.QT_RES - 1);
        for (let py = 0; py < MF.QT_RES; py++) {
          const sy = cy * ch + py * stepY;
          for (let px = 0; px < MF.QT_RES; px++) {
            const sx = cx * cw + px * stepX;
            const d = Math.hypot(sx - wx, sy - wy);
            if (d > radius) continue;
            const t = 1 - d / radius;
            const falloff = t * t * (3 - 2 * t);
            const n = MF.sampleBiomeNoise(mode, sx, sy, freq, seed);
            const idx = py * MF.QT_RES + px;
            let delta = n * strength * falloff;
            // Don't dig land below sea level unless using 'delta' or inverting (strength < 0)
            if (mode !== 'delta' && strength > 0 && delta < 0) {
              const currH = MF.sampleQT(qt, sx, sy);
              if (currH >= MF.SEA_LEVEL && currH + delta < MF.SEA_LEVEL + 0.003) {
                delta = Math.min(0, (MF.SEA_LEVEL + 0.003) - currH);
              }
            }
            const next = arr[idx] + delta;
            arr[idx] = targetLv === 0 ? MF.clamp(next, 0.0, 1.0) : MF.clamp(next, -0.85, 0.85);
          }
        }
      }
    }
  };
})((window.MapForge = window.MapForge || {}));
