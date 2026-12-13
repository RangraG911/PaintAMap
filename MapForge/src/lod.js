(function (MF) {
  'use strict';

  // Sparse on-demand LOD detail chunk overlay
  // Each chunk covers CHUNK_WORLD_SIZE x CHUNK_WORLD_SIZE in world units with CHUNK_RES x CHUNK_RES delta samples
  MF.CHUNK_RES = 32;
  MF.CHUNK_WORLD_W = 120; // 10x10 chunks cover 1200x800 (120x80)
  MF.CHUNK_WORLD_H = 80;
  MF.LOD_ZOOM_THRESHOLD = 2.2;

  MF.createLODStore = function () {
    return new Map(); // key "cx,cy" -> Float32Array(CHUNK_RES * CHUNK_RES)
  };

  MF.chunkKey = function (cx, cy) {
    return `${cx},${cy}`;
  };

  function getOrCreateChunk(store, cx, cy) {
    const key = MF.chunkKey(cx, cy);
    let arr = store.get(key);
    if (!arr) {
      arr = new Float32Array(MF.CHUNK_RES * MF.CHUNK_RES);
      store.set(key, arr);
    }
    return arr;
  }

  function sampleChunkDelta(store, wx, wy) {
    if (!store || store.size === 0) return 0;
    const cx = Math.floor(wx / MF.CHUNK_WORLD_W);
    const cy = Math.floor(wy / MF.CHUNK_WORLD_H);
    const arr = store.get(MF.chunkKey(cx, cy));
    if (!arr) return 0;

    const u = MF.clamp((wx - cx * MF.CHUNK_WORLD_W) / MF.CHUNK_WORLD_W, 0, 1) * (MF.CHUNK_RES - 1);
    const v = MF.clamp((wy - cy * MF.CHUNK_WORLD_H) / MF.CHUNK_WORLD_H, 0, 1) * (MF.CHUNK_RES - 1);
    const x0 = Math.floor(u), y0 = Math.floor(v);
    const x1 = Math.min(x0 + 1, MF.CHUNK_RES - 1);
    const y1 = Math.min(y0 + 1, MF.CHUNK_RES - 1);
    const tx = u - x0, ty = v - y0;

    const d00 = arr[y0 * MF.CHUNK_RES + x0];
    const d10 = arr[y0 * MF.CHUNK_RES + x1];
    const d01 = arr[y1 * MF.CHUNK_RES + x0];
    const d11 = arr[y1 * MF.CHUNK_RES + x1];
    return MF.lerp(MF.lerp(d00, d10, tx), MF.lerp(d01, d11, tx), ty);
  }

  // Total elevation = base global heightmap + sparse local LOD delta
  MF.sampleTotalHeight = function (state, wx, wy) {
    const base = MF.sampleHeight(state.heightmap, wx, wy);
    const delta = sampleChunkDelta(state.lodChunks, wx, wy);
    return MF.clamp(base + delta, 0.0, 1.0);
  };

  // Paint into sparse local detail chunks around (wx, wy)
  MF.paintLODDetail = function (state, wx, wy, radius, delta, smooth) {
    const minCX = Math.floor((wx - radius) / MF.CHUNK_WORLD_W);
    const maxCX = Math.floor((wx + radius) / MF.CHUNK_WORLD_W);
    const minCY = Math.floor((wy - radius) / MF.CHUNK_WORLD_H);
    const maxCY = Math.floor((wy + radius) / MF.CHUNK_WORLD_H);

    for (let cy = minCY; cy <= maxCY; cy++) {
      for (let cx = minCX; cx <= maxCX; cx++) {
        const arr = getOrCreateChunk(state.lodChunks, cx, cy);
        const copy = smooth ? arr.slice() : null;
        for (let py = 0; py < MF.CHUNK_RES; py++) {
          const sy = cy * MF.CHUNK_WORLD_H + (py / (MF.CHUNK_RES - 1)) * MF.CHUNK_WORLD_H;
          for (let px = 0; px < MF.CHUNK_RES; px++) {
            const sx = cx * MF.CHUNK_WORLD_W + (px / (MF.CHUNK_RES - 1)) * MF.CHUNK_WORLD_W;
            const d = Math.hypot(sx - wx, sy - wy);
            if (d > radius) continue;
            const t = 1 - d / radius;
            const falloff = t * t * (3 - 2 * t);
            const idx = py * MF.CHUNK_RES + px;
            if (smooth) {
              let sum = 0, cnt = 0;
              for (let oy = -1; oy <= 1; oy++) {
                const ny = py + oy;
                if (ny < 0 || ny >= MF.CHUNK_RES) continue;
                for (let ox = -1; ox <= 1; ox++) {
                  const nx = px + ox;
                  if (nx < 0 || nx >= MF.CHUNK_RES) continue;
                  sum += copy[ny * MF.CHUNK_RES + nx];
                  cnt++;
                }
              }
              arr[idx] = MF.lerp(arr[idx], sum / cnt, falloff * 0.5);
            } else {
              arr[idx] = MF.clamp(arr[idx] + delta * falloff, -0.45, 0.45);
            }
          }
        }
      }
    }
    state.heightDirty = true;
  };

  // Compute exact visible world bounds of the 2D camera viewport
  MF.getViewportWorldBounds = function (canvas) {
    const rect = canvas ? canvas.getBoundingClientRect() : { width: MF.WORLD_W, height: MF.WORLD_H };
    const cam = MF.state.camera;
    const halfW = (rect.width * 0.5) / (cam.zoom || 1);
    const halfH = (rect.height * 0.5) / (cam.zoom || 1);
    const cx = MF.WORLD_W * 0.5 + cam.x;
    const cy = MF.WORLD_H * 0.5 + cam.y;
    return {
      minX: MF.clamp(cx - halfW, 0, MF.WORLD_W),
      maxX: MF.clamp(cx + halfW, 0, MF.WORLD_W),
      minY: MF.clamp(cy - halfH, 0, MF.WORLD_H),
      maxY: MF.clamp(cy + halfH, 0, MF.WORLD_H),
    };
  };

  // Hybrid Land-Aware Auto-Normalize Range for the current viewport
  // Water (< SEA_LEVEL) stays blue/teal; land remaps green -> yellow -> coral -> red
  MF.computeViewportRange = function (state, bounds) {
    const isZoomed = state.camera.zoom >= 1.6;
    if (!isZoomed) {
      return { minLand: MF.SEA_LEVEL, maxLand: 1.0, minAll: 0.0, maxAll: 1.0, normalized: false };
    }
    let minLand = 1.0, maxLand = MF.SEA_LEVEL;
    let minAll = 1.0, maxAll = 0.0;
    const steps = 28;
    for (let y = 0; y <= steps; y++) {
      const wy = MF.lerp(bounds.minY, bounds.maxY, y / steps);
      for (let x = 0; x <= steps; x++) {
        const wx = MF.lerp(bounds.minX, bounds.maxX, x / steps);
        const h = MF.sampleTotalHeight(state, wx, wy);
        if (h < minAll) minAll = h;
        if (h > maxAll) maxAll = h;
        if (h >= MF.SEA_LEVEL) {
          if (h < minLand) minLand = h;
          if (h > maxLand) maxLand = h;
        }
      }
    }
    if (maxLand <= minLand) {
      minLand = MF.SEA_LEVEL;
      maxLand = Math.max(MF.SEA_LEVEL + 0.15, maxAll);
    } else if (maxLand - minLand < 0.08) {
      maxLand = minLand + 0.08;
    }
    if (maxAll - minAll < 0.05) maxAll = minAll + 0.05;
    return { minLand, maxLand, minAll, maxAll, normalized: true };
  };

  // Land-aware Spectral color mapping using the active viewport range
  MF.heightToColorLOD = function (h, range) {
    if (!range || !range.normalized || h < MF.SEA_LEVEL) {
      return MF.heightToRGB(h);
    }
    // Remap visible land [minLand, maxLand] -> [0.285, 1.0] (lowland green -> peak rose-red)
    const t = MF.clamp((h - range.minLand) / (range.maxLand - range.minLand), 0, 1);
    return MF.heightToRGB(0.285 + t * 0.715);
  };

  // Dynamic tool unlock: on macro maps, zooming into City/Village level unlocks all brushes!
  MF.isToolsUnlocked = function (state) {
    if (!MF.isMacroScale(state.scale)) return true;
    return state.camera.zoom >= MF.LOD_ZOOM_THRESHOLD;
  };
})((window.MapForge = window.MapForge || {}));
