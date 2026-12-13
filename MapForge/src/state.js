(function (MF) {
  'use strict';

  const STORAGE_KEY = 'mapforge_autosave_v1';
  const MAX_HISTORY = 35;

  MF.createEmptyHeightmap = function () {
    const hm = new Float32Array(MF.GRID_W * MF.GRID_H);
    hm.fill(0.505); // Just above sea level (0.50 = 0m)
    return hm;
  };

  MF.state = {
    scale: 'city',        // 'village' | 'town' | 'city' | 'state' | 'country' | 'continent' | 'world'
    sizeKm: { x: 2.5, y: 2.5 },
    workflow: 'generative', // 'generative' | 'sandbox'
    genParams: {
      seed: 1337,
      size: 'city',
      hasWalls: true,
      hasRiver: true,
      hasCoastline: false,
      districtCount: 7,
      chaos: 0.45,
    },
    heightmap: MF.createEmptyHeightmap(),
    quadtree: MF.createQuadtree(),
    walls: [],    // { id, points[], thickness, towers: bool, closed: bool }
    rivers: [],   // { id, points[], width, carveDepth }
    roads: [],    // { id, points[], width, quality (0..100) }
    lassos: [],   // { id, points[], density, scale, uniformity, seed }
    // Derived (recomputed automatically):
    buildings: [], // { x, y, w, d, angle, h, lassoId }
    gates: [],     // { x, y, angle, wallWidth, roadWidth }
    bridges: [],   // { x, y, angle, width, length }
    // Active tool state:
    activeTool: 'height', // 'height' | 'wall' | 'river' | 'road' | 'buildings' | 'liquify' | 'eraser' | 'pan'
    brush: {
      height:    { size: 56, strength: 0.015, targetHeight: 10000, altTargetHeight: -10000, contours: true },
      noise:     { mode: 'hills', size: 70, strength: 0.015, scale: 1.0 },
      wall:      { thickness: 8, towers: true },
      river:     { width: 22, carveDepth: 0.16 },
      road:      { width: 10, quality: 50 },
      buildings: { density: 65, scale: 1.0, uniformity: 40 },
      liquify:   { radius: 70, strength: 0.7 },
      eraser:    { radius: 24 },
    },
    // View state
    viewMode: '2d', // '2d' | '3d'
    terrain3DMode: 'stepped', // 'stepped' | 'smooth'
    camera: { x: 0, y: 0, zoom: 1 },
    // Flags
    heightDirty: true,
    onUpdate: null,
  };

  let undoStack = [];
  let redoStack = [];
  let saveTimer = null;

  function serializeState() {
    const s = MF.state;
    // Compress Float32Array to rounded compact integer array (0..1000) for fast localStorage
    const hmArr = new Array(s.heightmap.length);
    for (let i = 0; i < s.heightmap.length; i++) {
      hmArr[i] = Math.round(MF.clamp(s.heightmap[i], 0, 1) * 1000);
    }
    // Serialize sparse Quadtree levels compactly (skip empty/near-zero delta chunks)
    const qtArr = [];
    if (s.quadtree && s.quadtree.levels) {
      for (let lv = 0; lv < s.quadtree.levels.length; lv++) {
        const map = s.quadtree.levels[lv];
        if (!map || map.size === 0) continue;
        for (const [k, arr] of map.entries()) {
          let hasData = lv === 0;
          const compact = new Array(arr.length);
          for (let i = 0; i < arr.length; i++) {
            const v = Math.round(arr[i] * 1000);
            compact[i] = v;
            if (v !== 0) hasData = true;
          }
          if (hasData) qtArr.push([lv, k, compact]);
        }
      }
    }
    return JSON.stringify({
      v: 3,
      scale: s.scale,
      sizeKm: s.sizeKm,
      workflow: s.workflow,
      genParams: s.genParams,
      hm: hmArr,
      qt: qtArr,
      walls: s.walls,
      rivers: s.rivers,
      roads: s.roads,
      lassos: s.lassos,
    });
  }

  function applySerialized(jsonStr) {
    const data = JSON.parse(jsonStr);
    const s = MF.state;
    s.scale = data.scale || 'city';
    if (data.sizeKm) {
      s.sizeKm = data.sizeKm;
      if (MF.setWorldDimensions) MF.setWorldDimensions(s.sizeKm.x, s.sizeKm.y);
    }
    s.workflow = data.workflow || 'sandbox';
    if (data.genParams) s.genParams = Object.assign({}, s.genParams, data.genParams);
    if (Array.isArray(data.hm) && data.hm.length === MF.GRID_W * MF.GRID_H) {
      const hm = new Float32Array(data.hm.length);
      for (let i = 0; i < data.hm.length; i++) hm[i] = data.hm[i] / 1000;
      s.heightmap = hm;
    }
    if (Array.isArray(data.qt) && MF.createQuadtree) {
      const qt = MF.createQuadtree();
      for (const [lv, k, rawArr] of data.qt) {
        if (qt.levels[lv] && Array.isArray(rawArr)) {
          const arr = new Float32Array(rawArr.length);
          for (let i = 0; i < rawArr.length; i++) arr[i] = rawArr[i] / 1000;
          qt.levels[lv].set(k, arr);
        }
      }
      s.quadtree = qt;
    } else if (MF.syncBaseToQuadtree) {
      MF.syncBaseToQuadtree();
    }
    s.walls = data.walls || [];
    s.rivers = data.rivers || [];
    s.roads = data.roads || [];
    s.lassos = data.lassos || [];
    s.heightDirty = true;
    MF.recomputeDerived();
  }

  MF.pushUndo = function () {
    undoStack.push(serializeState());
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
    MF.updateHistoryButtons();
  };

  MF.undo = function () {
    if (undoStack.length === 0) return;
    redoStack.push(serializeState());
    const snap = undoStack.pop();
    applySerialized(snap);
    MF.scheduleSave();
    MF.updateHistoryButtons();
    if (MF.state.onUpdate) MF.state.onUpdate();
  };

  MF.redo = function () {
    if (redoStack.length === 0) return;
    undoStack.push(serializeState());
    const snap = redoStack.pop();
    applySerialized(snap);
    MF.scheduleSave();
    MF.updateHistoryButtons();
    if (MF.state.onUpdate) MF.state.onUpdate();
  };

  MF.updateHistoryButtons = function () {
    const u = document.getElementById('btn-undo');
    const r = document.getElementById('btn-redo');
    if (u) u.disabled = undoStack.length === 0;
    if (r) r.disabled = redoStack.length === 0;
  };

  MF.scheduleSave = function () {
    clearTimeout(saveTimer);
    try {
      localStorage.setItem(STORAGE_KEY, serializeState());
    } catch (err) {
      console.warn('Auto-save failed:', err);
    }
  };

  MF.tryLoadSave = function () {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      applySerialized(raw);
      return true;
    } catch (err) {
      console.warn('Auto-load failed:', err);
      return false;
    }
  };

  MF.clearMap = function (scale) {
    const s = MF.state;
    s.scale = scale || s.scale;
    s.heightmap = MF.createEmptyHeightmap();
    s.quadtree = MF.createQuadtree();
    s.walls = [];
    s.rivers = [];
    s.roads = [];
    s.lassos = [];
    s.buildings = [];
    s.gates = [];
    s.bridges = [];
    s.heightDirty = true;
    MF.scheduleSave();
  };

  // Sync generated heightmap into Quadtree Level 0
  MF.syncBaseToQuadtree = function () {
    const qt = MF.createQuadtree();
    const root = qt.levels[0].get('0,0');
    const res = MF.QT_RES;
    for (let y = 0; y < res; y++) {
      const wy = (y / (res - 1)) * MF.WORLD_H;
      for (let x = 0; x < res; x++) {
        const wx = (x / (res - 1)) * MF.WORLD_W;
        root[y * res + x] = MF.sampleHeight(MF.state.heightmap, wx, wy);
      }
    }
    MF.state.quadtree = qt;
  };

  // Unified elevation sampler (Quadtree Level 0+1+2+3)
  MF.getElevation = function (wx, wy) {
    if (MF.state.quadtree) return MF.sampleQT(MF.state.quadtree, wx, wy);
    return MF.sampleHeight(MF.state.heightmap, wx, wy);
  };
  MF.carveRiver = function (points, width, depth) {
    const hm = MF.state.heightmap;
    const halfW = Math.max(width * 0.62, 10);
    const bankBlend = Math.max(width * 0.42, 8);
    const totalR = halfW + bankBlend;
    const minX = Math.max(0, Math.floor(((Math.min(...points.map(p => p.x)) - totalR) / MF.WORLD_W) * (MF.GRID_W - 1)));
    const maxX = Math.min(MF.GRID_W - 1, Math.ceil(((Math.max(...points.map(p => p.x)) + totalR) / MF.WORLD_W) * (MF.GRID_W - 1)));
    const minY = Math.max(0, Math.floor(((Math.min(...points.map(p => p.y)) - totalR) / MF.WORLD_H) * (MF.GRID_H - 1)));
    const maxY = Math.min(MF.GRID_H - 1, Math.ceil(((Math.max(...points.map(p => p.y)) + totalR) / MF.WORLD_H) * (MF.GRID_H - 1)));

    const baseHm = hm.slice();
    const carveAmount = MF.clamp(depth * 0.85, 0.04, 0.24);

    for (let gy = minY; gy <= maxY; gy++) {
      const wy = (gy / (MF.GRID_H - 1)) * MF.WORLD_H;
      for (let gx = minX; gx <= maxX; gx++) {
        const wx = (gx / (MF.GRID_W - 1)) * MF.WORLD_W;
        const d = MF.distToPolyline({ x: wx, y: wy }, points, false);
        if (d < totalR) {
          let factor = 0;
          if (d <= halfW) {
            factor = 1.0; // flat square channel bed
          } else {
            const t = 1 - (d - halfW) / bankBlend;
            factor = t * t * (3 - 2 * t);
          }
          const idx = gy * MF.GRID_W + gx;
          hm[idx] = Math.max(0.02, baseHm[idx] - carveAmount * factor);
        }
      }
    }
    MF.state.heightDirty = true;
  };

  // Compute auto-gates (road × wall) and auto-bridges (road × river) and rebuild buildings
  MF.recomputeDerived = function () {
    const s = MF.state;
    const gates = [];
    const bridges = [];

    for (const road of s.roads) {
      const rpts = road.points;
      if (rpts.length < 2) continue;
      // Road × Wall => Gate
      for (const wall of s.walls) {
        const wpts = wall.points;
        const wn = wall.closed ? wpts.length : wpts.length - 1;
        for (let i = 0; i < rpts.length - 1; i++) {
          for (let j = 0; j < wn; j++) {
            const hit = MF.segmentIntersect(rpts[i], rpts[i + 1], wpts[j], wpts[(j + 1) % wpts.length]);
            if (hit) {
              // Avoid duplicate gates very close together
              if (!gates.some(g => MF.dist(g, hit) < 18)) {
                gates.push({
                  x: hit.x,
                  y: hit.y,
                  angle: hit.angle,
                  wallWidth: wall.thickness,
                  roadWidth: road.width,
                });
              }
            }
          }
        }
      }
      // Road × River => Bridge
      for (const river of s.rivers) {
        const rvpts = river.points;
        for (let i = 0; i < rpts.length - 1; i++) {
          for (let j = 0; j < rvpts.length - 1; j++) {
            const hit = MF.segmentIntersect(rpts[i], rpts[i + 1], rvpts[j], rvpts[j + 1]);
            if (hit) {
              if (!bridges.some(b => MF.dist(b, hit) < 22)) {
                bridges.push({
                  x: hit.x,
                  y: hit.y,
                  angle: hit.angle,
                  width: Math.max(road.width + 6, 14),
                  length: Math.max(river.width + 14, 30),
                });
              }
            }
          }
        }
      }
    }

    s.gates = gates;
    s.bridges = bridges;
    s.buildings = MF.generateAllBuildings(s);
  };
})((window.MapForge = window.MapForge || {}));
