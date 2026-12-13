(function (MF) {
  'use strict';

  // Full destructive regenerate into the unified editable map state
  MF.generateCity = function (params) {
    const p = Object.assign({}, MF.state.genParams, params || {});
    MF.state.genParams = p;
    MF.state.scale = p.size;

    const seed = (p.seed | 0) || 1;
    const rng = MF.mulberry32(seed);
    const W = MF.WORLD_W;
    const H = MF.WORLD_H;

    const maxKm = MF.state.sizeKm ? Math.max(MF.state.sizeKm.x, MF.state.sizeKm.y) : 2.5;

    // > 15 km => Macro Terrain (continents, mountains, oceans)
    if (maxKm > 15) {
      const hm = new Float32Array(MF.GRID_W * MF.GRID_H);
      const octFreq = maxKm > 400 ? 2.6 : maxKm > 100 ? 3.2 : 4.0;
      for (let gy = 0; gy < MF.GRID_H; gy++) {
        const ny = gy / (MF.GRID_H - 1);
        for (let gx = 0; gx < MF.GRID_W; gx++) {
          const nx = gx / (MF.GRID_W - 1);
          const cont = MF.fbm2(nx * octFreq, ny * octFreq * 0.75, seed + 13, 5);
          const ridge = 1 - Math.abs(MF.fbm2(nx * octFreq * 1.9 + 4.1, ny * octFreq * 1.5 + 2.3, seed + 71, 4) * 2 - 1);
          let h = cont * 0.65 + Math.pow(ridge, 2.4) * 0.42 - 0.08;
          if (p.size === 'world' || p.size === 'continent') {
            const edge = Math.min(nx, 1 - nx, ny, 1 - ny);
            if (edge < 0.14) h = MF.lerp(0.06, h, edge / 0.14);
          }
          hm[gy * MF.GRID_W + gx] = MF.clamp(h, 0.02, 0.98);
        }
      }
      MF.state.heightmap = hm;
      MF.state.walls = [];
      MF.state.rivers = [];
      MF.state.roads = [];
      MF.state.lassos = [];
      MF.state.heightDirty = true;
      MF.recomputeDerived();
      MF.scheduleSave();
      return;
    }

    const cx = W * 0.5 + (rng() - 0.5) * 80;
    const cy = H * 0.5 + (rng() - 0.5) * 60;

    // Scale presets
    const sizeCfg = {
      village: { radius: 135, roadCount: 3, districtMul: 0.65, wallThick: 6, roadW: 8 },
      town:    { radius: 205, roadCount: 4, districtMul: 1.0,  wallThick: 8, roadW: 10 },
      city:    { radius: 275, roadCount: 6, districtMul: 1.35, wallThick: 10, roadW: 12 },
    }[p.size] || { radius: 210, roadCount: 5, districtMul: 1.0, wallThick: 8, roadW: 10 };

    const chaos = MF.clamp(p.chaos, 0, 1);

    // 1. Heightmap (rolling lowland green + optional coastline & hills)
    const hm = new Float32Array(MF.GRID_W * MF.GRID_H);
    const coastSide = rng() < 0.5 ? 'south' : 'west';
    for (let gy = 0; gy < MF.GRID_H; gy++) {
      const ny = gy / (MF.GRID_H - 1);
      for (let gx = 0; gx < MF.GRID_W; gx++) {
        const nx = gx / (MF.GRID_W - 1);
        const n = MF.fbm2(nx * 4.2, ny * 3.1, seed + 17, 4);
        const hill = MF.fbm2(nx * 2.1 + 3.7, ny * 1.9 + 1.2, seed + 91, 3);
        let h = 0.34 + n * 0.16 + Math.pow(hill, 2.2) * 0.32;

        // Flatten slightly near city center for nice buildability
        const distC = Math.hypot((nx * W - cx) / sizeCfg.radius, (ny * H - cy) / sizeCfg.radius);
        if (distC < 1.15) {
          const t = 1 - MF.clamp(distC / 1.15, 0, 1);
          h = MF.lerp(h, 0.39 + n * 0.08, t * 0.72);
        }

        // Optional coastline dropping into deep blue ocean
        if (p.hasCoastline) {
          let edgeDist = coastSide === 'south'
            ? (1 - ny) + (n - 0.5) * 0.18
            : nx + (n - 0.5) * 0.16;
          const coastThresh = coastSide === 'south' ? 0.30 : 0.27;
          if (edgeDist < coastThresh) {
            const ct = MF.clamp(edgeDist / coastThresh, 0, 1);
            h = MF.lerp(0.05, MF.SEA_LEVEL - 0.01, ct * ct);
          } else if (edgeDist < coastThresh + 0.12) {
            const bt = (edgeDist - coastThresh) / 0.12;
            h = MF.lerp(MF.SEA_LEVEL + 0.03, h, bt);
          }
        }

        hm[gy * MF.GRID_W + gx] = MF.clamp(h, 0.02, 0.98);
      }
    }
    MF.state.heightmap = hm;
    MF.state.walls = [];
    MF.state.rivers = [];
    MF.state.roads = [];
    MF.state.lassos = [];

    // 2. Optional River
    if (p.hasRiver) {
      const riverPts = [];
      const horizontal = rng() < 0.6;
      const steps = 12;
      const wobble = 40 + chaos * 110;
      const phase = rng() * Math.PI * 2;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        if (horizontal) {
          const x = -20 + t * (W + 40);
          const y = cy + (rng() - 0.5) * 30 + Math.sin(t * Math.PI * 2.2 + phase) * wobble;
          riverPts.push({ x, y });
        } else {
          const y = -20 + t * (H + 40);
          const x = cx + (rng() - 0.5) * 30 + Math.sin(t * Math.PI * 2.0 + phase) * wobble;
          riverPts.push({ x, y });
        }
      }
      const smoothed = MF.smoothPolyline(riverPts, 2, false);
      const rWidth = p.size === 'city' ? 28 : p.size === 'town' ? 22 : 17;
      MF.state.rivers.push({
        id: MF.uid('river'),
        points: smoothed,
        width: rWidth,
        carveDepth: 0.16,
      });
      MF.carveRiver(smoothed, rWidth, 0.16);
    }

    // 3. Optional City Wall (organic polygonal ring)
    let wallPoly = null;
    if (p.hasWalls) {
      const segs = 12 + Math.floor(rng() * 6);
      const raw = [];
      const baseAngle = rng() * Math.PI * 2;
      for (let i = 0; i < segs; i++) {
        const a = baseAngle + (i / segs) * Math.PI * 2;
        const rMod = 1 + (rng() - 0.5) * (0.14 + chaos * 0.32);
        const rx = sizeCfg.radius * rMod;
        const ry = sizeCfg.radius * 0.82 * rMod;
        const px = cx + Math.cos(a) * rx;
        const py = cy + Math.sin(a) * ry;
        if (MF.sampleHeight(MF.state.heightmap, px, py) < MF.SEA_LEVEL + 0.01) {
          raw.push({
            x: cx + Math.cos(a) * rx * 0.72,
            y: cy + Math.sin(a) * ry * 0.72,
          });
        } else {
          raw.push({ x: px, y: py });
        }
      }
      wallPoly = MF.smoothPolyline(raw, 1, true);
      MF.state.walls.push({
        id: MF.uid('wall'),
        points: wallPoly,
        thickness: sizeCfg.wallThick,
        towers: true,
        closed: true,
      });
    }

    // 4. Radial + Ring Roads
    const roadCount = Math.max(2, Math.round(sizeCfg.roadCount + (rng() - 0.5) * 2));
    const startA = rng() * Math.PI * 2;
    for (let i = 0; i < roadCount; i++) {
      const a = startA + (i / roadCount) * Math.PI * 2 + (rng() - 0.5) * chaos * 0.45;
      const pts = [];
      const maxLen = Math.max(W, H) * 0.72;
      const steps = 8;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const bend = Math.sin(t * Math.PI * 1.6 + i) * (20 + chaos * 65) * t;
        const nx = cx + Math.cos(a) * t * maxLen - Math.sin(a) * bend;
        const ny = cy + Math.sin(a) * t * maxLen + Math.cos(a) * bend;
        pts.push({ x: nx, y: ny });
        if (nx < -10 || nx > W + 10 || ny < -10 || ny > H + 10) break;
      }
      MF.state.roads.push({
        id: MF.uid('road'),
        points: MF.smoothPolyline(pts, 2, false),
        width: sizeCfg.roadW,
        quality: p.size === 'city' ? 75 : p.size === 'town' ? 50 : 20,
      });
    }

    // Inner ring road connecting radial avenues
    if (p.size !== 'village') {
      const ringR = sizeCfg.radius * 0.56;
      const ringPts = [];
      const rSegs = 14;
      for (let i = 0; i < rSegs; i++) {
        const a = (i / rSegs) * Math.PI * 2;
        const mod = 1 + (rng() - 0.5) * (0.1 + chaos * 0.25);
        ringPts.push({ x: cx + Math.cos(a) * ringR * mod, y: cy + Math.sin(a) * ringR * 0.85 * mod });
      }
      ringPts.push({ x: ringPts[0].x, y: ringPts[0].y });
      MF.state.roads.push({
        id: MF.uid('road'),
        points: MF.smoothPolyline(ringPts, 1, true),
        width: Math.max(6, sizeCfg.roadW - 2),
        quality: p.size === 'city' ? 60 : 35,
      });
    }

    // 5. Organic District Lassos (dense center, medium inner wards, sparse outskirts)
    const numDistricts = Math.max(3, Math.round(p.districtCount * sizeCfg.districtMul));
    for (let i = 0; i < numDistricts; i++) {
      const isCore = i < Math.ceil(numDistricts * 0.4);
      const a = (i / numDistricts) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      const dist = isCore ? sizeCfg.radius * (0.12 + rng() * 0.28) : sizeCfg.radius * (0.48 + rng() * 0.36);
      const dcx = cx + Math.cos(a) * dist;
      const dcy = cy + Math.sin(a) * dist * 0.85;
      const dr = sizeCfg.radius * (isCore ? 0.36 + rng() * 0.16 : 0.26 + rng() * 0.16);

      const verts = 8 + Math.floor(rng() * 4);
      const poly = [];
      for (let v = 0; v < verts; v++) {
        const va = (v / verts) * Math.PI * 2;
        const vm = 0.72 + rng() * (0.42 + chaos * 0.25);
        poly.push({
          x: dcx + Math.cos(va) * dr * vm,
          y: dcy + Math.sin(va) * dr * 0.85 * vm,
        });
      }
      MF.state.lassos.push({
        id: MF.uid('lasso'),
        points: MF.smoothPolyline(poly, 1, true),
        density: isCore ? Math.round(70 + rng() * 25) : Math.round(35 + rng() * 35),
        scale: isCore ? Number((0.9 + rng() * 0.35).toFixed(2)) : Number((0.75 + rng() * 0.25).toFixed(2)),
        uniformity: isCore ? Math.round(55 + rng() * 30) : Math.round(20 + rng() * 35),
        seed: Math.floor(rng() * 1e6),
      });
    }

    MF.state.heightDirty = true;
    if (MF.syncBaseToQuadtree) MF.syncBaseToQuadtree();
    MF.recomputeDerived();
    MF.scheduleSave();
  };
})((window.MapForge = window.MapForge || {}));
