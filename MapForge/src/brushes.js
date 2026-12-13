(function (MF) {
  'use strict';

  let active = false;
  let panning = false;
  let spaceHeld = false;
  let fHeld = false;
  let fStartX = 0;
  let fStartVal = 0;
  let lastScreen = { x: 0, y: 0 };
  let lastWorld = { x: 0, y: 0 };
  let strokePts = [];
  let cursor = null;
  let undoPushed = false;
  let strokeBaseH = 0.5;

  // Find closest snap point on existing polylines (vertices first, then segment projection)
  function findSnapPoint(p, list, closedFlag, radius) {
    let best = null;
    let bestDist = radius;
    for (const item of list) {
      const pts = item.points;
      if (!pts || pts.length === 0) continue;
      for (const v of pts) {
        const d = MF.dist(p, v);
        if (d < bestDist) {
          bestDist = d;
          best = { x: v.x, y: v.y };
        }
      }
      const isClosed = closedFlag ? !!item.closed : false;
      const n = isClosed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const dx = b.x - a.x, dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        if (len2 === 0) continue;
        const t = MF.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1);
        const proj = { x: a.x + t * dx, y: a.y + t * dy };
        const d = MF.dist(p, proj);
        if (d < bestDist) {
          bestDist = d;
          best = proj;
        }
      }
    }
    return best;
  }

  function getActiveSizeRef() {
    const t = MF.state.activeTool;
    const b = MF.state.brush;
    if (t === 'height')    return { obj: b.height, key: 'size', min: 16, max: 160, mul: 0.7 };
    if (t === 'noise')     return { obj: b.noise, key: 'size', min: 16, max: 200, mul: 0.8 };
    if (t === 'wall')      return { obj: b.wall, key: 'thickness', min: 4, max: 18, mul: 0.1 };
    if (t === 'river')     return { obj: b.river, key: 'width', min: 8, max: 56, mul: 0.25 };
    if (t === 'road')      return { obj: b.road, key: 'width', min: 4, max: 28, mul: 0.15 };
    if (t === 'liquify')   return { obj: b.liquify, key: 'radius', min: 20, max: 180, mul: 0.8 };
    if (t === 'eraser')    return { obj: b.eraser, key: 'radius', min: 8, max: 80, mul: 0.35 };
    if (t === 'buildings') return { obj: b.buildings, key: 'scale', min: 0.5, max: 2.0, mul: 0.008 };
    return null;
  }

  MF.initBrushes = function (canvas) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && document.activeElement.tagName !== 'INPUT') {
        spaceHeld = true;
        canvas.style.cursor = 'grab';
      }
      if (e.key.toLowerCase() === 'f' && !fHeld && !e.ctrlKey && !e.metaKey && document.activeElement.tagName !== 'INPUT') {
        const ref = getActiveSizeRef();
        if (ref) {
          fHeld = true;
          fStartX = lastScreen.x;
          fStartVal = ref.obj[ref.key];
          canvas.style.cursor = 'ew-resize';
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) MF.redo();
        else MF.undo();
      }
      if (MF.state.viewMode === '2d' && cursor) {
        MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        spaceHeld = false;
        canvas.style.cursor = '';
      }
      if (e.key.toLowerCase() === 'f') {
        fHeld = false;
        canvas.style.cursor = '';
      }
      if (MF.state.viewMode === '2d' && cursor) {
        MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
      }
    });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('wheel', (e) => {
      if (MF.state.viewMode !== '2d') return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = MF.screenToWorld(sx, sy);

      const factor = e.deltaY < 0 ? 1.18 : 0.85;
      const minZoom = Math.min(0.25, 320 / Math.max(MF.WORLD_W, MF.WORLD_H));
      MF.state.camera.zoom = MF.clamp(MF.state.camera.zoom * factor, minZoom, 12.0);

      const after = MF.screenToWorld(sx, sy);
      MF.state.camera.x += before.x - after.x;
      MF.state.camera.y += before.y - after.y;
      MF.state.heightDirty = true; // update zoom-based contour levels (4..36)
      MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
    }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      if (MF.state.viewMode !== '2d' || fHeld) return;
      canvas.setPointerCapture(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      let w = MF.screenToWorld(sx, sy);
      lastScreen = { x: sx, y: sy };
      lastWorld = w;
      cursor = w;

      if (e.button === 1 || e.button === 2 || spaceHeld || MF.state.activeTool === 'pan') {
        panning = true;
        canvas.style.cursor = 'grabbing';
        return;
      }

      active = true;
      undoPushed = false;
      const tool = MF.state.activeTool;

      if (tool === 'height') {
        MF.pushUndo(); undoPushed = true;
        strokeBaseH = MF.getElevation(w.x, w.y);
        applyHeightBrush(w, e.altKey, e.shiftKey);
        MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
      } else if (tool === 'noise') {
        MF.pushUndo(); undoPushed = true;
        applyNoiseBrush(w, e.altKey, e.shiftKey);
        MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
      } else if (tool === 'eraser') {
        MF.pushUndo(); undoPushed = true;
        applyEraser(w);
        MF.render2D({ cursor });
      } else if (tool === 'liquify') {
        MF.pushUndo(); undoPushed = true;
      } else if (tool === 'wall' || tool === 'river' || tool === 'road' || tool === 'buildings') {
        let snapPoint = null;
        if (tool === 'wall') snapPoint = findSnapPoint(w, MF.state.walls, true, 24);
        if (tool === 'river') snapPoint = findSnapPoint(w, MF.state.rivers, false, 28);
        if (snapPoint) w = snapPoint;
        strokePts = [w];
        MF.render2D({ cursor: w, snapPoint, activePoints: strokePts, type: tool, closed: tool === 'buildings' });
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (MF.state.viewMode !== '2d') return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      // Hold F + move mouse to scale active brush size smoothly
      if (fHeld) {
        const ref = getActiveSizeRef();
        if (ref) {
          const dx = sx - fStartX;
          let nextVal = fStartVal + dx * ref.mul;
          nextVal = MF.clamp(nextVal, ref.min, ref.max);
          ref.obj[ref.key] = ref.key === 'scale' ? Number(nextVal.toFixed(2)) : Math.round(nextVal);
          if (MF.refreshBrushSettings) MF.refreshBrushSettings();
        }
        MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
        return;
      }

      const w = MF.screenToWorld(sx, sy);
      cursor = w;
      lastScreen = { x: sx, y: sy };

      if (panning) {
        const dx = (e.movementX || 0) / MF.state.camera.zoom;
        const dy = (e.movementY || 0) / MF.state.camera.zoom;
        MF.state.camera.x -= dx;
        MF.state.camera.y -= dy;
        MF.state.heightDirty = true;
        MF.render2D();
        return;
      }

      const tool = MF.state.activeTool;
      let snapPoint = null;
      if (tool === 'wall') snapPoint = findSnapPoint(w, MF.state.walls, true, 24);
      if (tool === 'river') snapPoint = findSnapPoint(w, MF.state.rivers, false, 28);

      if (!active) {
        MF.render2D({ cursor, snapPoint, altKey: e.altKey, shiftKey: e.shiftKey });
        return;
      }

      if (tool === 'height') {
        applyHeightBrush(w, e.altKey, e.shiftKey);
        MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
      } else if (tool === 'noise') {
        applyNoiseBrush(w, e.altKey, e.shiftKey);
        MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
      } else if (tool === 'eraser') {
        applyEraser(w);
        MF.render2D({ cursor });
      } else if (tool === 'liquify') {
        applyLiquify(w, w.x - lastWorld.x, w.y - lastWorld.y);
        MF.render2D({ cursor });
      } else if (tool === 'wall' || tool === 'river' || tool === 'road' || tool === 'buildings') {
        const pt = snapPoint || w;
        if (strokePts.length === 0 || MF.dist(strokePts[strokePts.length - 1], pt) > 5) {
          strokePts.push(pt);
        }
        MF.render2D({ cursor: pt, snapPoint, activePoints: strokePts, type: tool, closed: tool === 'buildings' });
      }

      lastWorld = w;
    });

    const finishPointer = (e) => {
      if (panning) {
        panning = false;
        canvas.style.cursor = spaceHeld ? 'grab' : '';
        return;
      }
      if (!active) return;
      active = false;
      const tool = MF.state.activeTool;

      if ((tool === 'wall' || tool === 'river' || tool === 'road' || tool === 'buildings') && strokePts.length >= 2) {
        const simp = MF.simplifyStroke(strokePts, 7);
        if (tool === 'wall' && simp.length >= 2) {
          MF.pushUndo();
          const startSnap = findSnapPoint(simp[0], MF.state.walls, true, 24);
          if (startSnap) simp[0] = startSnap;
          const endSnap = findSnapPoint(simp[simp.length - 1], MF.state.walls, true, 24);
          if (endSnap) simp[simp.length - 1] = endSnap;

          const closed = !startSnap && !endSnap && simp.length >= 4 && MF.dist(simp[0], simp[simp.length - 1]) < 32;
          MF.state.walls.push({
            id: MF.uid('wall'),
            points: MF.smoothPolyline(simp, 1, closed),
            thickness: MF.state.brush.wall.thickness,
            towers: MF.state.brush.wall.towers,
            closed,
          });
          MF.recomputeDerived();
        } else if (tool === 'river' && simp.length >= 2) {
          MF.pushUndo();
          const startSnap = findSnapPoint(simp[0], MF.state.rivers, false, 28);
          if (startSnap) simp[0] = startSnap;
          const endSnap = findSnapPoint(simp[simp.length - 1], MF.state.rivers, false, 28);
          if (endSnap) simp[simp.length - 1] = endSnap;

          const smoothed = MF.smoothPolyline(simp, 2, false);
          MF.state.rivers.push({
            id: MF.uid('river'),
            points: smoothed,
            width: MF.state.brush.river.width,
            carveDepth: MF.state.brush.river.carveDepth,
          });
          MF.carveRiver(smoothed, MF.state.brush.river.width, MF.state.brush.river.carveDepth);
          MF.recomputeDerived();
        } else if (tool === 'road' && simp.length >= 2) {
          MF.pushUndo();
          MF.state.roads.push({
            id: MF.uid('road'),
            points: MF.smoothPolyline(simp, 2, false),
            width: MF.state.brush.road.width,
            quality: MF.state.brush.road.quality,
          });
          MF.recomputeDerived();
        } else if (tool === 'buildings' && simp.length >= 3) {
          MF.pushUndo();
          MF.state.lassos.push({
            id: MF.uid('lasso'),
            points: MF.smoothPolyline(simp, 1, true),
            density: MF.state.brush.buildings.density,
            scale: MF.state.brush.buildings.scale,
            uniformity: MF.state.brush.buildings.uniformity,
            seed: Math.floor(Math.random() * 1e6),
          });
          MF.recomputeDerived();
        }
        MF.scheduleSave();
      } else if (undoPushed) {
        if (tool === 'height' || tool === 'noise' || tool === 'liquify' || tool === 'eraser') {
          MF.recomputeDerived();
          MF.scheduleSave();
        }
      }

      strokePts = [];
      MF.render2D({ cursor, altKey: e.altKey, shiftKey: e.shiftKey });
    };

    canvas.addEventListener('pointerup', finishPointer);
    canvas.addEventListener('pointercancel', finishPointer);
    canvas.addEventListener('pointerleave', () => {
      cursor = null;
      MF.render2D();
    });
  };

  function applyHeightBrush(w, lower, smooth) {
    // Screen-space constant radius (% of screen) + zoom-aware Quadtree painting
    const zoom = MF.state.camera.zoom || 1;
    const radius = MF.state.brush.height.size / zoom;

    if (smooth) {
      MF.paintQT(MF.state.quadtree, w.x, w.y, radius, 0, true);
      MF.state.heightDirty = true;
      return;
    }

    // Push terrain smoothly toward Target Height (or Alt Target Height when holding Alt)
    const targetM = lower ? MF.state.brush.height.altTargetHeight : MF.state.brush.height.targetHeight;
    const targetH = MF.clamp(MF.SEA_LEVEL + targetM / (MF.MAX_ELEV_M * 2), 0.0, 1.0);
    const currH = MF.getElevation(w.x, w.y);
    const diff = targetH - currH;
    const step = MF.clamp(diff, -0.35, 0.35) * MF.state.brush.height.strength * 0.6;

    MF.paintQT(MF.state.quadtree, w.x, w.y, radius, step, false);
    MF.state.heightDirty = true;
  }

  function applyNoiseBrush(w, invert, smooth) {
    const zoom = MF.state.camera.zoom || 1;
    const nb = MF.state.brush.noise;
    const radius = nb.size / zoom;
    if (smooth) {
      MF.paintQT(MF.state.quadtree, w.x, w.y, radius, 0, true);
      MF.state.heightDirty = true;
      return;
    }
    const str = (invert ? -1 : 1) * nb.strength * 0.15;
    const seed = (MF.state.genParams && MF.state.genParams.seed) || 1337;
    MF.paintNoiseQT(MF.state.quadtree, w.x, w.y, radius, str, nb.mode, nb.scale, seed);
    MF.state.heightDirty = true;
  }

  function applyLiquify(center, dx, dy) {
    if (Math.hypot(dx, dy) < 0.2) return;
    const radius = MF.state.brush.liquify.radius;
    const str = MF.state.brush.liquify.strength;
    const lists = [MF.state.walls, MF.state.rivers, MF.state.roads, MF.state.lassos];
    let changed = false;

    for (const list of lists) {
      for (const item of list) {
        for (const p of item.points) {
          const d = Math.hypot(p.x - center.x, p.y - center.y);
          if (d < radius) {
            const t = 1 - d / radius;
            const falloff = t * t * str;
            p.x += dx * falloff;
            p.y += dy * falloff;
            changed = true;
          }
        }
      }
    }
    if (changed) {
      MF.recomputeDerived();
    }
  }

  // Eraser removes any stroke or lasso touched by the cursor
  function applyEraser(w) {
    const r = MF.state.brush.eraser.radius;
    const s = MF.state;
    let changed = false;

    const keepStroke = (item, closed = false) => {
      const hit = MF.distToPolyline(w, item.points, closed) <= r + (item.width || item.thickness || 4) * 0.5;
      if (hit) { changed = true; return false; }
      return true;
    };

    s.walls = s.walls.filter((item) => keepStroke(item, item.closed));
    s.rivers = s.rivers.filter((item) => keepStroke(item, false));
    s.roads = s.roads.filter((item) => keepStroke(item, false));
    s.lassos = s.lassos.filter((item) => {
      const hit = MF.distToPolyline(w, item.points, true) <= r || MF.pointInPolygon(w, item.points);
      if (hit) { changed = true; return false; }
      return true;
    });

    if (changed) {
      MF.recomputeDerived();
    }
  }
})((window.MapForge = window.MapForge || {}));
