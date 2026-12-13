(function (MF) {
  'use strict';

  // Higher-res offscreen texture for razor-sharp, smooth topographic contour lines
  const HM_TEX_W = 300;
  const HM_TEX_H = 200;
  const hmCanvas = document.createElement('canvas');
  hmCanvas.width = HM_TEX_W;
  hmCanvas.height = HM_TEX_H;
  const hmCtx = hmCanvas.getContext('2d');
  const hmImg = hmCtx.createImageData(HM_TEX_W, HM_TEX_H);

  let _canvas = null;
  let _ctx = null;

  MF.initRender2D = function (canvas) {
    _canvas = canvas;
    _ctx = canvas.getContext('2d');
    MF.resize2D();
    window.addEventListener('resize', () => {
      MF.resize2D();
      MF.render2D();
    });
  };

  MF.resize2D = function () {
    if (!_canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = _canvas.getBoundingClientRect();
    _canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    _canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    _ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  // Screen <-> World coordinate transforms
  MF.screenToWorld = function (sx, sy) {
    const rect = _canvas.getBoundingClientRect();
    const cam = MF.state.camera;
    return {
      x: (sx - rect.width * 0.5) / cam.zoom + MF.WORLD_W * 0.5 + cam.x,
      y: (sy - rect.height * 0.5) / cam.zoom + MF.WORLD_H * 0.5 + cam.y,
    };
  };

  MF.fitCamera = function () {
    if (!_canvas) return;
    const rect = _canvas.getBoundingClientRect();
    const z = Math.min(rect.width / (MF.WORLD_W * 1.06), rect.height / (MF.WORLD_H * 1.06));
    MF.state.camera.x = 0;
    MF.state.camera.y = 0;
    MF.state.camera.zoom = Math.max(0.0005, z);
  };

  // Cached vector contour segments computed via Marching Squares for the active viewport bounds
  let contourMinor = [];
  let contourMajor = [];
  let shorelineSegs = [];
  let cachedBounds = { minX: 0, minY: 0, maxX: MF.WORLD_W, maxY: MF.WORLD_H };

  function lerpIso(p0, v0, p1, v1, iso) {
    const t = (iso - v0) / ((v1 - v0) || 1e-6);
    return [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
  }

  function extractIsoSegmentsBounds(grid, gw, gh, b, iso, out) {
    const cw = (b.maxX - b.minX) / (gw - 1);
    const ch = (b.maxY - b.minY) / (gh - 1);

    for (let y = 0; y < gh - 1; y++) {
      const y0 = b.minY + y * ch;
      const y1 = y0 + ch;
      const row0 = y * gw;
      const row1 = (y + 1) * gw;
      for (let x = 0; x < gw - 1; x++) {
        const v0 = grid[row0 + x];
        const v1 = grid[row0 + x + 1];
        const v2 = grid[row1 + x + 1];
        const v3 = grid[row1 + x];

        let mask = 0;
        if (v0 >= iso) mask |= 1;
        if (v1 >= iso) mask |= 2;
        if (v2 >= iso) mask |= 4;
        if (v3 >= iso) mask |= 8;
        if (mask === 0 || mask === 15) continue;

        const x0 = b.minX + x * cw;
        const x1 = x0 + cw;
        const p0 = [x0, y0], p1 = [x1, y0], p2 = [x1, y1], p3 = [x0, y1];

        const pts = [];
        if (((mask & 1) !== 0) !== ((mask & 2) !== 0)) pts.push(lerpIso(p0, v0, p1, v1, iso));
        if (((mask & 2) !== 0) !== ((mask & 4) !== 0)) pts.push(lerpIso(p1, v1, p2, v2, iso));
        if (((mask & 4) !== 0) !== ((mask & 8) !== 0)) pts.push(lerpIso(p2, v2, p3, v3, iso));
        if (((mask & 8) !== 0) !== ((mask & 1) !== 0)) pts.push(lerpIso(p3, v3, p0, v0, iso));

        if (pts.length === 2) {
          out.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
        } else if (pts.length === 4) {
          out.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
          out.push(pts[2][0], pts[2][1], pts[3][0], pts[3][1]);
        }
      }
    }
  }

  function rebuildHeightmapTexture() {
    const rect = _canvas.getBoundingClientRect();
    const cam = MF.state.camera;
    const halfW = (rect.width * 0.5) / (cam.zoom || 1);
    const halfH = (rect.height * 0.5) / (cam.zoom || 1);
    const vcx = MF.WORLD_W * 0.5 + cam.x;
    const vcy = MF.WORLD_H * 0.5 + cam.y;
    const vx0 = MF.clamp(vcx - halfW, 0, MF.WORLD_W);
    const vx1 = MF.clamp(vcx + halfW, 0, MF.WORLD_W);
    const vy0 = MF.clamp(vcy - halfH, 0, MF.WORLD_H);
    const vy1 = MF.clamp(vcy + halfH, 0, MF.WORLD_H);
    const b = (vx1 - vx0 > 1 && vy1 - vy0 > 1)
      ? { minX: vx0, minY: vy0, maxX: vx1, maxY: vy1 }
      : { minX: 0, minY: 0, maxX: MF.WORLD_W, maxY: MF.WORLD_H };
    cachedBounds = b;

    const bw = b.maxX - b.minX;
    const bh = b.maxY - b.minY;

    // Sample viewport ONCE into a fast 150x100 grid (20x faster than 5x per-pixel sampling!)
    const cgW = 150, cgH = 100;
    const cg = new Float32Array(cgW * cgH);
    for (let gy = 0; gy < cgH; gy++) {
      const wy = b.minY + (gy / (cgH - 1)) * bh;
      for (let gx = 0; gx < cgW; gx++) {
        const wx = b.minX + (gx / (cgW - 1)) * bw;
        cg[gy * cgW + gx] = MF.getElevation(wx, wy);
      }
    }

    hmCanvas.width = cgW;
    hmCanvas.height = cgH;
    const img = hmCtx.createImageData(cgW, cgH);
    const data = img.data;

    for (let y = 0; y < cgH; y++) {
      for (let x = 0; x < cgW; x++) {
        const idx = y * cgW + x;
        const rawH = cg[idx];
        const h = Math.round(rawH * 255) / 255;
        let [r, g, bCol] = MF.heightToRGB(h);

        const hL = cg[y * cgW + Math.max(0, x - 1)];
        const hR = cg[y * cgW + Math.min(cgW - 1, x + 1)];
        const hU = cg[Math.max(0, y - 1) * cgW + x];
        const hD = cg[Math.min(cgH - 1, y + 1) * cgW + x];

        const shade = ((hL - hR) + (hU - hD)) * 2.0;
        const sMul = MF.clamp(1 + shade, 0.84, 1.14);
        const p = idx * 4;
        data[p] = MF.clamp(Math.round(r * sMul), 0, 255);
        data[p + 1] = MF.clamp(Math.round(g * sMul), 0, 255);
        data[p + 2] = MF.clamp(Math.round(bCol * sMul), 0, 255);
        data[p + 3] = 255;
      }
    }
    hmCtx.putImageData(img, 0, 0);

    // Smoothly divide height into 64 altitude zones (16 when zoomed far out -> 64 when zoomed in)
    const zoom = cam.zoom || 1;
    const zoomT = MF.clamp((Math.log2(zoom) + 2) / 5.5, 0, 1);
    const targetLevels = Math.round(MF.lerp(16, 64, zoomT));

    contourMinor = [];
    contourMajor = [];
    shorelineSegs = [];
    for (let i = 1; i < targetLevels; i++) {
      const iso = i / targetLevels;
      if (Math.abs(iso - MF.SEA_LEVEL) < 0.015) continue;
      extractIsoSegmentsBounds(cg, cgW, cgH, b, iso, i % 5 === 0 ? contourMajor : contourMinor);
    }
    extractIsoSegmentsBounds(cg, cgW, cgH, b, MF.SEA_LEVEL, shorelineSegs);

    MF.state.heightDirty = false;
  }

  function strokeSegments(ctx, segs, color, width) {
    if (!segs || segs.length === 0) return;
    ctx.beginPath();
    for (let i = 0; i < segs.length; i += 4) {
      ctx.moveTo(segs[i], segs[i + 1]);
      ctx.lineTo(segs[i + 2], segs[i + 3]);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function tracePolyline(ctx, pts, closed = false) {
    if (!pts || pts.length === 0) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    if (closed) ctx.closePath();
  }

  function drawRoad(ctx, road) {
    const pts = road.points;
    if (pts.length < 2) return;
    const w = road.width;
    const q = MF.clamp(road.quality, 0, 100);

    // Base ink outline
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    tracePolyline(ctx, pts, false);
    ctx.strokeStyle = 'rgba(49, 30, 15, 0.72)';
    ctx.lineWidth = w + 3;
    ctx.stroke();

    // Base fill color interpolated: 0% dirt -> 50% gravel -> 100% asphalt
    let baseColor = '#9b7752';
    let patchColor = '#8f877b';
    let patchProb = 0;

    if (q <= 50) {
      const t = q / 50; // 0..1 from dirt to gravel
      const r = Math.round(MF.lerp(155, 146, t));
      const g = Math.round(MF.lerp(119, 138, t));
      const b = Math.round(MF.lerp(82, 126, t));
      baseColor = `rgb(${r},${g},${b})`;
      patchColor = t < 0.5 ? '#8f877b' : '#9b7752';
      patchProb = t < 0.5 ? t * 1.4 : (1 - t) * 1.4;
    } else {
      const t = (q - 50) / 50; // 0..1 from gravel to asphalt
      const r = Math.round(MF.lerp(146, 68, t));
      const g = Math.round(MF.lerp(138, 65, t));
      const b = Math.round(MF.lerp(126, 63, t));
      baseColor = `rgb(${r},${g},${b})`;
      patchColor = '#9b7752'; // dirt patches on asphalt
      patchProb = (1 - t) * 0.85;
    }

    tracePolyline(ctx, pts, false);
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = w;
    ctx.stroke();

    // Quality blending patches (deterministic based on road id)
    if (patchProb > 0.04) {
      let seed = 0;
      for (let i = 0; i < road.id.length; i++) seed += road.id.charCodeAt(i) * (i + 7);
      const rng = MF.mulberry32(seed);
      ctx.fillStyle = patchColor;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const segLen = MF.dist(a, b);
        const steps = Math.max(1, Math.floor(segLen / 10));
        for (let k = 0; k < steps; k++) {
          if (rng() < patchProb) {
            const t = rng();
            const px = MF.lerp(a.x, b.x, t) + (rng() - 0.5) * w * 0.35;
            const py = MF.lerp(a.y, b.y, t) + (rng() - 0.5) * w * 0.35;
            ctx.beginPath();
            ctx.arc(px, py, (0.18 + rng() * 0.25) * w, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Faint center dash for high-quality asphalt roads
    if (q >= 80) {
      ctx.save();
      tracePolyline(ctx, pts, false);
      ctx.strokeStyle = 'rgba(244, 228, 201, 0.55)';
      ctx.lineWidth = Math.max(1, w * 0.09);
      ctx.setLineDash([8, 8]);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Layered river drawing so intersecting/merged river strokes blend seamlessly with no dark bank seams
  function drawRiversMerged(ctx, rivers) {
    if (!rivers || rivers.length === 0) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Pass 1: Dark ink banks for all rivers
    ctx.strokeStyle = '#311e0f';
    for (const river of rivers) {
      if (river.points.length < 2) continue;
      tracePolyline(ctx, river.points, false);
      ctx.lineWidth = river.width + 4;
      ctx.stroke();
    }

    // Pass 2: Outer shallow water for all rivers
    ctx.strokeStyle = '#349ee4';
    for (const river of rivers) {
      if (river.points.length < 2) continue;
      tracePolyline(ctx, river.points, false);
      ctx.lineWidth = river.width;
      ctx.stroke();
    }

    // Pass 3: Deep center current for all rivers
    ctx.strokeStyle = '#1b5fc9';
    for (const river of rivers) {
      if (river.points.length < 2) continue;
      tracePolyline(ctx, river.points, false);
      ctx.lineWidth = Math.max(4, river.width * 0.58);
      ctx.stroke();
    }
  }

  function drawWall(ctx, wall) {
    const pts = wall.points;
    if (pts.length < 2) return;
    const t = wall.thickness;

    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';

    // Subtle cast shadow
    ctx.save();
    ctx.translate(2.5, 2.5);
    tracePolyline(ctx, pts, wall.closed);
    ctx.strokeStyle = 'rgba(49, 30, 15, 0.35)';
    ctx.lineWidth = t + 3;
    ctx.stroke();
    ctx.restore();

    // Ink outer wall
    tracePolyline(ctx, pts, wall.closed);
    ctx.strokeStyle = '#311e0f';
    ctx.lineWidth = t + 3.5;
    ctx.stroke();

    // Stone parapet fill
    tracePolyline(ctx, pts, wall.closed);
    ctx.strokeStyle = '#f4e4c9';
    ctx.lineWidth = t - 1;
    ctx.stroke();

    // Inner battlement line
    tracePolyline(ctx, pts, wall.closed);
    ctx.strokeStyle = '#8b7355';
    ctx.lineWidth = Math.max(1.2, t * 0.25);
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Auto towers at corners & intervals
    if (wall.towers) {
      let acc = 0;
      const n = wall.closed ? pts.length : pts.length - 1;
      const drawTower = (x, y) => {
        ctx.fillStyle = '#d1ae8d';
        ctx.strokeStyle = '#311e0f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, t * 0.85, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      };
      drawTower(pts[0].x, pts[0].y);
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const d = MF.dist(a, b);
        acc += d;
        if (acc >= 75) {
          acc = 0;
          drawTower(b.x, b.y);
        }
      }
    }
  }

  function drawBuildings(ctx, buildings) {
    for (const b of buildings) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);

      const hw = b.w * 0.5;
      const hd = b.d * 0.5;

      // Crisp Watabou shadow
      ctx.fillStyle = 'rgba(49, 30, 15, 0.34)';
      ctx.fillRect(-hw + 2.5, -hd + 2.5, b.w, b.d);

      // Warm cream/stone roof fill
      ctx.fillStyle = '#f4e4c9';
      ctx.strokeStyle = '#311e0f';
      ctx.lineWidth = 1.4;
      ctx.fillRect(-hw, -hd, b.w, b.d);
      ctx.strokeRect(-hw, -hd, b.w, b.d);

      // Subtle roof ridge line
      ctx.strokeStyle = 'rgba(49, 30, 15, 0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-hw + 1, 0);
      ctx.lineTo(hw - 1, 0);
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawGates(ctx, gates) {
    for (const g of gates) {
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.angle);
      const rw = Math.max(g.roadWidth + 4, 14);
      const ww = Math.max(g.wallWidth + 4, 12);

      // Road opening
      ctx.fillStyle = '#d1ae8d';
      ctx.fillRect(-ww * 0.5, -rw * 0.5, ww, rw);

      // Twin gatehouse pillars
      ctx.fillStyle = '#f4e4c9';
      ctx.strokeStyle = '#311e0f';
      ctx.lineWidth = 2;
      ctx.fillRect(-ww * 0.55, -rw * 0.5 - 5, ww * 1.1, 6);
      ctx.strokeRect(-ww * 0.55, -rw * 0.5 - 5, ww * 1.1, 6);
      ctx.fillRect(-ww * 0.55, rw * 0.5 - 1, ww * 1.1, 6);
      ctx.strokeRect(-ww * 0.55, rw * 0.5 - 1, ww * 1.1, 6);
      ctx.restore();
    }
  }

  function drawBridges(ctx, bridges) {
    for (const br of bridges) {
      ctx.save();
      ctx.translate(br.x, br.y);
      ctx.rotate(br.angle);
      const len = br.length;
      const w = br.width;

      ctx.fillStyle = 'rgba(49, 30, 15, 0.32)';
      ctx.fillRect(-len * 0.5 + 2, -w * 0.5 + 2, len, w);

      ctx.fillStyle = '#d1ae8d';
      ctx.strokeStyle = '#311e0f';
      ctx.lineWidth = 2;
      ctx.fillRect(-len * 0.5, -w * 0.5, len, w);
      ctx.strokeRect(-len * 0.5, -w * 0.5, len, w);

      // Plank hatching
      ctx.strokeStyle = 'rgba(49, 30, 15, 0.35)';
      ctx.lineWidth = 1;
      for (let x = -len * 0.4; x <= len * 0.4; x += 5) {
        ctx.beginPath();
        ctx.moveTo(x, -w * 0.5);
        ctx.lineTo(x, w * 0.5);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  MF.render2D = function (overlay) {
    if (!_ctx || !_canvas) return;
    if (MF.state.heightDirty) rebuildHeightmapTexture();

    const rect = _canvas.getBoundingClientRect();
    const ctx = _ctx;
    const cam = MF.state.camera;

    // Background parchment/ink void outside map border
    ctx.fillStyle = '#311e0f';
    ctx.fillRect(0, 0, rect.width, rect.height);

    ctx.save();
    ctx.translate(rect.width * 0.5, rect.height * 0.5);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-MF.WORLD_W * 0.5 - cam.x, -MF.WORLD_H * 0.5 - cam.y);

    // 1. Topographic heightmap (viewport-locked) + crisp vector Marching Squares contours
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(hmCanvas, cachedBounds.minX, cachedBounds.minY, cachedBounds.maxX - cachedBounds.minX, cachedBounds.maxY - cachedBounds.minY);
    if (MF.state.brush.height.contours) {
      ctx.save();
      ctx.lineCap = 'round';
      strokeSegments(ctx, contourMinor, 'rgba(49, 30, 15, 0.22)', 0.7 / cam.zoom);
      strokeSegments(ctx, contourMajor, 'rgba(49, 30, 15, 0.45)', 1.25 / cam.zoom);
      ctx.restore();
    }
    strokeSegments(ctx, shorelineSegs, 'rgba(49, 30, 15, 0.85)', 1.6 / cam.zoom);

    // Crisp outer map border
    ctx.strokeStyle = '#311e0f';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, MF.WORLD_W, MF.WORLD_H);

    // 2. Lasso outlines when Buildings / Liquify / Eraser tool is active
    if (MF.state.activeTool === 'buildings' || MF.state.activeTool === 'liquify' || MF.state.activeTool === 'eraser') {
      ctx.save();
      ctx.strokeStyle = 'rgba(49, 30, 15, 0.48)';
      ctx.fillStyle = 'rgba(244, 228, 201, 0.14)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      for (const l of MF.state.lassos) {
        tracePolyline(ctx, l.points, true);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Rivers (always drawn on top of heightmap, merged seamlessly)
    drawRiversMerged(ctx, MF.state.rivers);

    // 4. Roads
    for (const road of MF.state.roads) drawRoad(ctx, road);

    // 5. Bridges (over rivers, under buildings/walls)
    drawBridges(ctx, MF.state.bridges);

    // 6. Buildings
    drawBuildings(ctx, MF.state.buildings);

    // 7. Walls
    for (const w of MF.state.walls) drawWall(ctx, w);

    // 8. Gates
    drawGates(ctx, MF.state.gates);

    // 9. Active stroke / lasso preview at TRUE brush thickness
    if (overlay && overlay.activePoints && overlay.activePoints.length > 1) {
      ctx.save();
      if (overlay.type === 'buildings') {
        tracePolyline(ctx, overlay.activePoints, true);
        ctx.fillStyle = 'rgba(244, 228, 201, 0.25)';
        ctx.strokeStyle = '#311e0f';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.fill();
        ctx.stroke();
      } else if (overlay.type === 'river') {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const rw = MF.state.brush.river.width;
        tracePolyline(ctx, overlay.activePoints, false);
        ctx.strokeStyle = 'rgba(49, 30, 15, 0.85)';
        ctx.lineWidth = rw + 4;
        ctx.stroke();
        ctx.strokeStyle = '#349ee4';
        ctx.lineWidth = rw;
        ctx.stroke();
        ctx.strokeStyle = '#1b5fc9';
        ctx.lineWidth = Math.max(4, rw * 0.58);
        ctx.stroke();
      } else if (overlay.type === 'wall') {
        ctx.lineCap = 'square';
        ctx.lineJoin = 'miter';
        const wt = MF.state.brush.wall.thickness;
        tracePolyline(ctx, overlay.activePoints, false);
        ctx.strokeStyle = '#311e0f';
        ctx.lineWidth = wt + 3.5;
        ctx.stroke();
        ctx.strokeStyle = '#f4e4c9';
        ctx.lineWidth = wt - 1;
        ctx.stroke();
      } else if (overlay.type === 'road') {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const w = MF.state.brush.road.width;
        const q = MF.state.brush.road.quality;
        tracePolyline(ctx, overlay.activePoints, false);
        ctx.strokeStyle = 'rgba(49, 30, 15, 0.72)';
        ctx.lineWidth = w + 3;
        ctx.stroke();
        ctx.strokeStyle = q < 33 ? '#9b7752' : q < 70 ? '#928a7e' : '#44413f';
        ctx.lineWidth = w;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 10. Brush cursor ring (shows true size/thickness for ALL brushes)
    if (overlay && overlay.cursor) {
      const tool = MF.state.activeTool;
      let radius = 0;
      let color = '#f4e4c9';
      if (tool === 'height') {
        radius = MF.state.brush.height.size / cam.zoom;
        color = overlay.shiftKey ? '#f4e4c9' : overlay.altKey ? '#349ee4' : '#e05a2b';
      } else if (tool === 'noise') {
        radius = MF.state.brush.noise.size / cam.zoom;
        color = overlay.altKey ? '#349ee4' : '#838562';
      } else if (tool === 'wall') {
        radius = MF.state.brush.wall.thickness * 0.5;
        color = '#f4e4c9';
      } else if (tool === 'river') {
        radius = MF.state.brush.river.width * 0.5;
        color = '#349ee4';
      } else if (tool === 'road') {
        radius = MF.state.brush.road.width * 0.5;
        color = '#d1ae8d';
      } else if (tool === 'liquify') {
        radius = MF.state.brush.liquify.radius;
        color = '#f4e4c9';
      } else if (tool === 'eraser') {
        radius = MF.state.brush.eraser.radius;
        color = '#cc2222';
      }
      if (radius > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(overlay.cursor.x, overlay.cursor.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = '#311e0f';
        ctx.lineWidth = 3 / cam.zoom;
        ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6 / cam.zoom;
        ctx.stroke();
        ctx.restore();
      }

      // Snap indicator circle when snapping wall/river
      if (overlay.snapPoint) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(overlay.snapPoint.x, overlay.snapPoint.y, 7 / cam.zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#f4e4c9';
        ctx.strokeStyle = '#311e0f';
        ctx.lineWidth = 2 / cam.zoom;
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Live elevation meter readout under cursor (from 4-level Quadtree!)
      const ch = MF.getElevation(overlay.cursor.x, overlay.cursor.y);
      const meters = MF.heightToMeters(ch);
      const txt = `${meters > 0 ? '+' : ''}${meters} m`;
      ctx.save();
      const fs = 12 / cam.zoom;
      ctx.font = `bold ${fs}px Georgia, serif`;
      const tw = ctx.measureText(txt).width;
      const ox = overlay.cursor.x + (radius > 0 ? radius + 8 / cam.zoom : 14 / cam.zoom);
      const oy = overlay.cursor.y + 4 / cam.zoom;
      const padX = 5 / cam.zoom;
      const padY = 3 / cam.zoom;
      ctx.fillStyle = 'rgba(244, 228, 201, 0.92)';
      ctx.strokeStyle = '#311e0f';
      ctx.lineWidth = 1.4 / cam.zoom;
      ctx.fillRect(ox - padX, oy - fs - padY + 2 / cam.zoom, tw + padX * 2, fs + padY * 2);
      ctx.strokeRect(ox - padX, oy - fs - padY + 2 / cam.zoom, tw + padX * 2, fs + padY * 2);
      ctx.fillStyle = '#311e0f';
      ctx.fillText(txt, ox, oy);
      ctx.restore();
    }

    ctx.restore();

    // Update live bottom-right scale bar (real-world distance matching zoom & sizeKm)
    const sbLine = document.getElementById('scale-bar-line');
    const sbLabel = document.getElementById('scale-bar-label');
    if (sbLine && sbLabel) {
      const kmX = (MF.state.sizeKm && MF.state.sizeKm.x) ? MF.state.sizeKm.x : 2.5;
      const metersPerWorldPx = (kmX * 1000) / MF.WORLD_W;
      const metersPerScreenPx = metersPerWorldPx / cam.zoom;
      const targetMeters = metersPerScreenPx * 95;
      const niceSteps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000];
      let bestM = niceSteps[0];
      for (const st of niceSteps) {
        if (st <= targetMeters * 1.25) bestM = st;
      }
      const barPx = MF.clamp(Math.round(bestM / metersPerScreenPx), 36, 150);
      sbLine.style.width = `${barPx}px`;
      sbLabel.textContent = bestM >= 1000 ? `${bestM / 1000} km` : `${bestM} m`;
    }
  };
})((window.MapForge = window.MapForge || {}));
