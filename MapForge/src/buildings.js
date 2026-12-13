(function (MF) {
  'use strict';

  // Generate buildings inside all lasso polygons, respecting terrain, roads, rivers, and walls
  MF.generateAllBuildings = function (state) {
    const out = [];
    const MAX_SLOPE = 0.0085; // Skip extreme mountain cliff slopes

    for (const lasso of state.lassos) {
      if (!lasso.points || lasso.points.length < 3) continue;
      const rng = MF.mulberry32(lasso.seed || 42);
      const bounds = MF.polygonBounds(lasso.points);
      const density = MF.clamp(lasso.density / 100, 0.05, 1.0);
      const scale = MF.clamp(lasso.scale, 0.4, 2.5);
      const jitter = 1 - MF.clamp(lasso.uniformity / 100, 0, 1); // higher uniformity = less random rotation

      const baseW = 14 * scale;
      const baseD = 10 * scale;
      // Tighter spacing for higher density
      const step = Math.max(10, MF.lerp(42, 16, density) * scale);

      // Compute dominant orientation of the lasso (or nearest road) for neat street alignment
      let baseAngle = 0;
      if (state.roads.length > 0) {
        const cx = (bounds.minX + bounds.maxX) * 0.5;
        const cy = (bounds.minY + bounds.maxY) * 0.5;
        let bestDist = Infinity;
        for (const r of state.roads) {
          for (let i = 0; i < r.points.length - 1; i++) {
            const d = MF.distToSegment({ x: cx, y: cy }, r.points[i], r.points[i + 1]);
            if (d < bestDist) {
              bestDist = d;
              baseAngle = Math.atan2(r.points[i + 1].y - r.points[i].y, r.points[i + 1].x - r.points[i].x);
            }
          }
        }
      }

      const placed = [];

      for (let y = bounds.minY + step * 0.5; y <= bounds.maxY; y += step) {
        for (let x = bounds.minX + step * 0.5; x <= bounds.maxX; x += step) {
          if (rng() > 0.35 + density * 0.65) continue;

          const px = x + (rng() - 0.5) * step * (0.2 + jitter * 0.55);
          const py = y + (rng() - 0.5) * step * (0.2 + jitter * 0.55);
          const p = { x: px, y: py };

          if (!MF.pointInPolygon(p, lasso.points)) continue;

          // Smart terrain masking: skip deep water and extreme cliff slopes
          const h = MF.sampleHeight(state.heightmap, px, py);
          if (h < MF.SEA_LEVEL + 0.015) continue;
          const slope = MF.sampleSlope(state.heightmap, px, py);
          if (slope > MAX_SLOPE) continue;

          // Building size
          const w = baseW * (0.72 + rng() * 0.62);
          const d = baseD * (0.72 + rng() * 0.62);
          const clearance = Math.hypot(w, d) * 0.52;

          // Cross-brush interaction: clear buildings along rivers
          let blocked = false;
          for (const river of state.rivers) {
            if (MF.distToPolyline(p, river.points, false) < river.width * 0.65 + clearance * 0.6) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;

          // Cross-brush interaction: clear buildings along roads
          for (const road of state.roads) {
            if (MF.distToPolyline(p, road.points, false) < road.width * 0.65 + clearance * 0.55) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;

          // Avoid clipping through city walls
          for (const wall of state.walls) {
            if (MF.distToPolyline(p, wall.points, wall.closed) < wall.thickness * 0.65 + clearance * 0.45) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;

          // Avoid overlapping other buildings in the same lasso or previously placed
          const minDist = clearance * 0.92;
          for (const b of placed) {
            if (Math.hypot(px - b.x, py - b.y) < minDist + b.r * 0.65) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;

          // Slight alignment snap toward nearest road segment
          let angle = baseAngle;
          let nearestRoad = Infinity;
          for (const r of state.roads) {
            for (let i = 0; i < r.points.length - 1; i++) {
              const dist = MF.distToSegment(p, r.points[i], r.points[i + 1]);
              if (dist < nearestRoad && dist < 85) {
                nearestRoad = dist;
                angle = Math.atan2(r.points[i + 1].y - r.points[i].y, r.points[i + 1].x - r.points[i].x);
              }
            }
          }
          angle += (rng() - 0.5) * jitter * Math.PI * 0.9;

          const height = (8 + rng() * 14) * scale * (0.75 + density * 0.45);
          const b = { x: px, y: py, w, d, angle, h: height, r: clearance, lassoId: lasso.id };
          placed.push(b);
          out.push(b);
        }
      }
    }

    return out;
  };
})((window.MapForge = window.MapForge || {}));
