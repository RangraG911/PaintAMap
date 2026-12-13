(function (MF) {
  'use strict';

  const HEIGHT_SCALE = 175;
  let container = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let worldGroup = null;
  let rafId = null;

  // Custom lightweight orbit camera state
  const orbit = {
    yaw: 0.65,
    pitch: 0.72,
    distance: 780,
    target: { x: 0, y: 35, z: 0 },
    dragging: false,
    panning: false,
    lastX: 0,
    lastY: 0,
  };

  // Normalize any world size (200 m -> 1000 km) into a clean 1200-unit 3D diorama stage
  function getDioramaScale() {
    return 1200 / Math.max(MF.WORLD_W, MF.WORLD_H);
  }

  function worldTo3D(wx, wy, h) {
    const ds = getDioramaScale();
    return {
      x: (wx - MF.WORLD_W * 0.5) * ds,
      y: h * HEIGHT_SCALE,
      z: (wy - MF.WORLD_H * 0.5) * ds,
    };
  }

  function updateCameraTransform() {
    if (!camera) return;
    const cx = orbit.target.x + orbit.distance * Math.cos(orbit.pitch) * Math.sin(orbit.yaw);
    const cy = orbit.target.y + orbit.distance * Math.sin(orbit.pitch);
    const cz = orbit.target.z + orbit.distance * Math.cos(orbit.pitch) * Math.cos(orbit.yaw);
    camera.position.set(cx, cy, cz);
    camera.lookAt(orbit.target.x, orbit.target.y, orbit.target.z);
  }

  MF.initRender3D = function (el) {
    container = el;
    if (typeof THREE === 'undefined') {
      console.error('Three.js not loaded');
      return;
    }

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x311e0f, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x311e0f, 1200, 2600);

    camera = new THREE.PerspectiveCamera(45, 1, 1, 4000);
    updateCameraTransform();

    // Lighting
    const hemi = new THREE.HemisphereLight(0xf4e4c9, 0x525032, 0.72);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4df, 0.92);
    sun.position.set(420, 680, 340);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 100;
    sun.shadow.camera.far = 2000;
    const d = 680;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    worldGroup = new THREE.Group();
    scene.add(worldGroup);

    // Pointer controls
    const dom = renderer.domElement;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('pointerdown', (e) => {
      dom.setPointerCapture(e.pointerId);
      orbit.lastX = e.clientX;
      orbit.lastY = e.clientY;
      if (e.button === 2 || e.button === 1) orbit.panning = true;
      else orbit.dragging = true;
    });
    dom.addEventListener('pointermove', (e) => {
      const dx = e.clientX - orbit.lastX;
      const dy = e.clientY - orbit.lastY;
      orbit.lastX = e.clientX;
      orbit.lastY = e.clientY;
      if (orbit.dragging) {
        orbit.yaw -= dx * 0.007;
        orbit.pitch = MF.clamp(orbit.pitch + dy * 0.007, 0.14, 1.48);
        updateCameraTransform();
      } else if (orbit.panning) {
        const panScale = orbit.distance * 0.0014;
        const rightX = Math.cos(orbit.yaw);
        const rightZ = -Math.sin(orbit.yaw);
        const fwdX = -Math.sin(orbit.yaw);
        const fwdZ = -Math.cos(orbit.yaw);
        orbit.target.x -= (dx * rightX - dy * fwdX) * panScale;
        orbit.target.z -= (dx * rightZ - dy * fwdZ) * panScale;
        updateCameraTransform();
      }
    });
    dom.addEventListener('pointerup', () => {
      orbit.dragging = false;
      orbit.panning = false;
    });
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      orbit.distance = MF.clamp(orbit.distance * (e.deltaY > 0 ? 1.1 : 0.9), 180, 1800);
      updateCameraTransform();
    }, { passive: false });

    window.addEventListener('resize', () => {
      if (MF.state.viewMode === '3d') MF.resize3D();
    });
  };

  MF.resize3D = function () {
    if (!renderer || !container || !camera) return;
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  function clearWorldGroup() {
    while (worldGroup.children.length > 0) {
      const child = worldGroup.children.pop();
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
        else child.material.dispose();
      }
    }
  }

  MF.rebuild3DScene = function () {
    if (!worldGroup) return;
    clearWorldGroup();
    const s = MF.state;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);

    const ds = getDioramaScale();
    const dW = MF.WORLD_W * ds;
    const dH = MF.WORLD_H * ds;

    if (s.terrain3DMode === 'smooth') {
      // Smooth Fast Terrain Mesh with crisp 2400x1600 vector contour texture
      const segX = MF.GRID_W - 1;
      const segY = MF.GRID_H - 1;
      const terrainGeo = new THREE.PlaneGeometry(dW, dH, segX, segY);
      terrainGeo.rotateX(-Math.PI / 2);

      const LEVELS = 36;
      const pos = terrainGeo.attributes.position;
      for (let gy = 0; gy < MF.GRID_H; gy++) {
        const wy = (gy / (MF.GRID_H - 1)) * MF.WORLD_H;
        for (let gx = 0; gx < MF.GRID_W; gx++) {
          const wx = (gx / (MF.GRID_W - 1)) * MF.WORLD_W;
          pos.setY(gy * MF.GRID_W + gx, MF.getElevation(wx, wy) * HEIGHT_SCALE);
        }
      }
      terrainGeo.computeVertexNormals();

      const TEX_W = 2400, TEX_H = 1600;
      const tCanvas = document.createElement('canvas');
      tCanvas.width = TEX_W; tCanvas.height = TEX_H;
      const tCtx = tCanvas.getContext('2d');

      const cW = 300, cH = 200;
      const cCanvas = document.createElement('canvas');
      cCanvas.width = cW; cCanvas.height = cH;
      const cCtx = cCanvas.getContext('2d');
      const cImg = cCtx.createImageData(cW, cH);
      for (let y = 0; y < cH; y++) {
        const wy = (y / (cH - 1)) * MF.WORLD_H;
        for (let x = 0; x < cW; x++) {
          const wx = (x / (cW - 1)) * MF.WORLD_W;
          const h = MF.getElevation(wx, wy);
          const [r, g, b] = MF.heightToRGB(Math.floor(h * LEVELS) / LEVELS);
          const p = (y * cW + x) * 4;
          cImg.data[p] = r; cImg.data[p + 1] = g; cImg.data[p + 2] = b; cImg.data[p + 3] = 255;
        }
      }
      cCtx.putImageData(cImg, 0, 0);
      tCtx.imageSmoothingEnabled = true;
      tCtx.drawImage(cCanvas, 0, 0, TEX_W, TEX_H);

      const gw = MF.GRID_W, gh = MF.GRID_H;
      const cw = TEX_W / (gw - 1), ch = TEX_H / (gh - 1);
      tCtx.lineCap = 'round';
      for (let lv = 1; lv < LEVELS; lv++) {
        const iso = lv / LEVELS;
        const isMajor = lv % 5 === 0;
        tCtx.beginPath();
        for (let y = 0; y < gh - 1; y++) {
          const y0 = y * ch, y1 = (y + 1) * ch;
          const r0 = y * gw, r1 = (y + 1) * gw;
          for (let x = 0; x < gw - 1; x++) {
            const v0 = s.heightmap[r0 + x], v1 = s.heightmap[r0 + x + 1];
            const v2 = s.heightmap[r1 + x + 1], v3 = s.heightmap[r1 + x];
            let mask = 0;
            if (v0 >= iso) mask |= 1;
            if (v1 >= iso) mask |= 2;
            if (v2 >= iso) mask |= 4;
            if (v3 >= iso) mask |= 8;
            if (mask === 0 || mask === 15) continue;
            const x0 = x * cw, x1 = (x + 1) * cw;
            const pts = [];
            const interp = (ax, ay, av, bx, by, bv) => {
              const t = (iso - av) / ((bv - av) || 1e-6);
              return [ax + (bx - ax) * t, ay + (by - ay) * t];
            };
            if (((mask & 1) !== 0) !== ((mask & 2) !== 0)) pts.push(interp(x0, y0, v0, x1, y0, v1));
            if (((mask & 2) !== 0) !== ((mask & 4) !== 0)) pts.push(interp(x1, y0, v1, x1, y1, v2));
            if (((mask & 4) !== 0) !== ((mask & 8) !== 0)) pts.push(interp(x1, y1, v2, x0, y1, v3));
            if (((mask & 8) !== 0) !== ((mask & 1) !== 0)) pts.push(interp(x0, y1, v3, x0, y0, v0));
            if (pts.length >= 2) {
              tCtx.moveTo(pts[0][0], pts[0][1]); tCtx.lineTo(pts[1][0], pts[1][1]);
              if (pts.length === 4) { tCtx.moveTo(pts[2][0], pts[2][1]); tCtx.lineTo(pts[3][0], pts[3][1]); }
            }
          }
        }
        tCtx.strokeStyle = isMajor ? 'rgba(32, 20, 10, 0.85)' : 'rgba(32, 20, 10, 0.52)';
        tCtx.lineWidth = isMajor ? 1.5 : 0.9;
        tCtx.stroke();
      }

      const terrainTex = new THREE.CanvasTexture(tCanvas);
      terrainTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const terrainMesh = new THREE.Mesh(
        terrainGeo,
        new THREE.MeshStandardMaterial({ map: terrainTex, roughness: 0.9, metalness: 0.02 })
      );
      terrainMesh.receiveShadow = true;
      worldGroup.add(terrainMesh);
    } else {
    // 1. TRUE 3D STACKED VECTOR CONTOUR LAYERS (36 clean ExtrudeGeometry plates)
    const LAYERS = 36;
    const layerThickness = HEIGHT_SCALE / LAYERS;
    const gw = MF.GRID_W, gh = MF.GRID_H;
    const cw = dW / (gw - 1);
    const ch = dH / (gh - 1);

    const baseColor = MF.heightToRGB(0);
    const baseMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(baseColor[0] / 255, baseColor[1] / 255, baseColor[2] / 255),
      roughness: 0.9,
      metalness: 0.02,
    });
    const baseSlab = new THREE.Mesh(boxGeo, baseMat);
    baseSlab.scale.set(dW, layerThickness, dH);
    baseSlab.position.set(0, layerThickness * 0.5, 0);
    baseSlab.receiveShadow = true;
    worldGroup.add(baseSlab);

    function extractContourLoops(hm, iso) {
      const segs = [];
      const interp = (ax, ay, av, bx, by, bv) => {
        const t = (iso - av) / ((bv - av) || 1e-6);
        return [ax + (bx - ax) * t, ay + (by - ay) * t];
      };
      const pw = gw + 2;
      const ph = gh + 2;
      const sampleP = (x, y) => {
        if (x === 0 || y === 0 || x === pw - 1 || y === ph - 1) return -0.1;
        return hm[(y - 1) * gw + (x - 1)];
      };
      for (let y = 0; y < ph - 1; y++) {
        const y0 = MF.clamp((y - 1) * ch, 0, MF.WORLD_H);
        const y1 = MF.clamp(y * ch, 0, MF.WORLD_H);
        for (let x = 0; x < pw - 1; x++) {
          const v0 = sampleP(x, y), v1 = sampleP(x + 1, y);
          const v2 = sampleP(x + 1, y + 1), v3 = sampleP(x, y + 1);
          let mask = 0;
          if (v0 >= iso) mask |= 1;
          if (v1 >= iso) mask |= 2;
          if (v2 >= iso) mask |= 4;
          if (v3 >= iso) mask |= 8;
          if (mask === 0 || mask === 15) continue;
          const x0 = MF.clamp((x - 1) * cw, 0, MF.WORLD_W);
          const x1 = MF.clamp(x * cw, 0, MF.WORLD_W);
          const pts = [];
          if (((mask & 1) !== 0) !== ((mask & 2) !== 0)) pts.push(interp(x0, y0, v0, x1, y0, v1));
          if (((mask & 2) !== 0) !== ((mask & 4) !== 0)) pts.push(interp(x1, y0, v1, x1, y1, v2));
          if (((mask & 4) !== 0) !== ((mask & 8) !== 0)) pts.push(interp(x1, y1, v2, x0, y1, v3));
          if (((mask & 8) !== 0) !== ((mask & 1) !== 0)) pts.push(interp(x0, y1, v3, x0, y0, v0));
          if (pts.length === 2) segs.push([pts[0], pts[1]]);
          else if (pts.length === 4) { segs.push([pts[0], pts[1]]); segs.push([pts[2], pts[3]]); }
        }
      }
      if (segs.length === 0) return [];
      const key = (p) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
      const adj = new Map();
      const addAdj = (k, segIdx, endIdx) => {
        let arr = adj.get(k);
        if (!arr) { arr = []; adj.set(k, arr); }
        arr.push([segIdx, endIdx]);
      };
      for (let i = 0; i < segs.length; i++) {
        addAdj(key(segs[i][0]), i, 0);
        addAdj(key(segs[i][1]), i, 1);
      }
      const used = new Uint8Array(segs.length);
      const loops = [];
      for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue;
        used[i] = 1;
        const loop = [segs[i][0], segs[i][1]];
        let curr = segs[i][1];
        let safety = 0;
        while (safety++ < 15000) {
          const list = adj.get(key(curr));
          let nextIdx = -1, nextPt = null;
          if (list) {
            for (const [si, ei] of list) {
              if (!used[si]) { nextIdx = si; nextPt = segs[si][1 - ei]; break; }
            }
          }
          if (nextIdx === -1) break;
          used[nextIdx] = 1;
          loop.push(nextPt);
          curr = nextPt;
        }
        if (loop.length >= 4) loops.push(loop);
      }
      return loops;
    }

    for (let lv = 1; lv < LAYERS; lv++) {
      const iso = lv / LAYERS;
      const loops = extractContourLoops(s.heightmap, iso);
      if (loops.length === 0) continue;
      const [r, g, b] = MF.heightToRGB(iso);
      const layerMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(r / 255, g / 255, b / 255),
        roughness: 0.9,
        metalness: 0.02,
      });
      const shapes = [];
      for (const loop of loops) {
        const clean = [];
        for (let i = 0; i < loop.length; i++) {
          const p = loop[i];
          if (clean.length === 0 || Math.hypot(p[0] - clean[clean.length - 1][0], p[1] - clean[clean.length - 1][1]) >= 6.0) {
            clean.push(p);
          }
        }
        if (clean.length < 3) continue;
        const shape = new THREE.Shape();
        shape.moveTo(clean[0][0] - MF.WORLD_W * 0.5, -(clean[0][1] - MF.WORLD_H * 0.5));
        for (let i = 1; i < clean.length; i++) {
          shape.lineTo(clean[i][0] - MF.WORLD_W * 0.5, -(clean[i][1] - MF.WORLD_H * 0.5));
        }
        shape.closePath();
        shapes.push(shape);
      }
      if (shapes.length > 0) {
        try {
          const geo = new THREE.ExtrudeGeometry(shapes, { depth: layerThickness, bevelEnabled: false, curveSegments: 1 });
          geo.rotateX(-Math.PI / 2);
          const mesh = new THREE.Mesh(geo, layerMat);
          mesh.position.y = lv * layerThickness;
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          worldGroup.add(mesh);
        } catch (err) {
          console.warn('Skipped degenerate contour layer', lv, err);
        }
      }
    }
    }

    // 2. Translucent Water Plane at SEA_LEVEL (reveals ocean & carved riverbeds)
    const waterGeo = new THREE.PlaneGeometry(dW, dH);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x2682d6,
      transparent: true,
      opacity: 0.72,
      roughness: 0.25,
      metalness: 0.15,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = MF.SEA_LEVEL * HEIGHT_SCALE + 0.6;
    worldGroup.add(waterMesh);

    // 3. Simple Grey/White Extruded Buildings (InstancedMesh for 2 draw calls total!)
    const bMatLight = new THREE.MeshStandardMaterial({ color: 0xefefef, roughness: 0.78 });
    const bMatGrey = new THREE.MeshStandardMaterial({ color: 0xc9c6c0, roughness: 0.82 });
    const lightList = [];
    const greyList = [];
    for (let i = 0; i < s.buildings.length; i++) {
      if (i % 3 === 0) greyList.push(s.buildings[i]);
      else lightList.push(s.buildings[i]);
    }

    const dummy = new THREE.Object3D();
    function addBuildingInstances(list, mat) {
      if (list.length === 0) return;
      const inst = new THREE.InstancedMesh(boxGeo, mat, list.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        const groundH = MF.getElevation(b.x, b.y);
        const p3 = worldTo3D(b.x, b.y, groundH);
        const foundation = 14;
        const bh = b.h * ds;
        const totalH = bh + foundation;
        dummy.position.set(p3.x, p3.y + bh * 0.5 - foundation * 0.5, p3.z);
        dummy.rotation.set(0, -b.angle, 0);
        dummy.scale.set(b.w * ds, totalH, b.d * ds);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      worldGroup.add(inst);
    }
    addBuildingInstances(lightList, bMatLight);
    addBuildingInstances(greyList, bMatGrey);

    // 4. Walls & Towers
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xd9d4cc, roughness: 0.85 });
    const towerGeo = new THREE.CylinderGeometry(1, 1.05, 1, 10);

    for (const wall of s.walls) {
      const pts = wall.points;
      const n = wall.closed ? pts.length : pts.length - 1;
      const wh = 22;
      let acc = 0;

      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const len = MF.dist(a, b) * ds;
        if (len < 0.2) continue;
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        const mh = MF.getElevation(mx, my);
        const mp = worldTo3D(mx, my, mh);
        const angle = Math.atan2(b.y - a.y, b.x - a.x);

        const seg = new THREE.Mesh(boxGeo, wallMat);
        seg.scale.set(len + 1.5 * ds, wh * ds + 14, wall.thickness * ds);
        seg.position.set(mp.x, mp.y + (wh * ds) * 0.5 - 7, mp.z);
        seg.rotation.y = -angle;
        seg.castShadow = true;
        seg.receiveShadow = true;
        worldGroup.add(seg);

        if (wall.towers) {
          acc += MF.dist(a, b);
          if (i === 0 || acc >= 75) {
            acc = 0;
            const th = MF.getElevation(b.x, b.y);
            const tp = worldTo3D(b.x, b.y, th);
            const tower = new THREE.Mesh(towerGeo, wallMat);
            const tr = wall.thickness * 0.9 * ds;
            tower.scale.set(tr, wh * ds + 22, tr);
            tower.position.set(tp.x, tp.y + (wh * ds + 8) * 0.5 - 7, tp.z);
            tower.castShadow = true;
            tower.receiveShadow = true;
            worldGroup.add(tower);
          }
        }
      }
    }

    // 4b. Gates (twin taller gatehouse pillars + overhead stone arch lintel)
    const gateMat = new THREE.MeshStandardMaterial({ color: 0xe6ddd0, roughness: 0.82 });
    const archMat = new THREE.MeshStandardMaterial({ color: 0xbfb5a6, roughness: 0.88 });
    for (const g of s.gates) {
      const gh = MF.getElevation(g.x, g.y);
      const gp = worldTo3D(g.x, g.y, gh);
      const gateGroup = new THREE.Group();
      gateGroup.position.set(gp.x, gp.y, gp.z);
      gateGroup.rotation.y = -g.angle;

      const rw = Math.max(g.roadWidth + 4, 14) * ds;
      const ww = Math.max(g.wallWidth + 4, 12) * ds;
      const pillarH = 34 * ds;

      const leftPillar = new THREE.Mesh(boxGeo, gateMat);
      leftPillar.scale.set(ww * 1.1, pillarH + 14, 7);
      leftPillar.position.set(0, pillarH * 0.5 - 7, -rw * 0.5 - 3);
      leftPillar.castShadow = true;
      leftPillar.receiveShadow = true;

      const rightPillar = new THREE.Mesh(boxGeo, gateMat);
      rightPillar.scale.set(ww * 1.1, pillarH + 14, 7);
      rightPillar.position.set(0, pillarH * 0.5 - 7, rw * 0.5 + 3);
      rightPillar.castShadow = true;
      rightPillar.receiveShadow = true;

      const lintel = new THREE.Mesh(boxGeo, archMat);
      lintel.scale.set(ww * 1.05, 8, rw + 14);
      lintel.position.set(0, pillarH - 6, 0);
      lintel.castShadow = true;
      lintel.receiveShadow = true;

      gateGroup.add(leftPillar, rightPillar, lintel);
      worldGroup.add(gateGroup);
    }

    // Helper: resample a polyline smoothly every ~stepPx for terrain-conforming ribbons
    function resampleCurve(points, stepPx) {
      if (points.length < 2) return points.slice();
      const out = [points[0]];
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        const len = MF.dist(a, b);
        const segs = Math.max(1, Math.ceil(len / stepPx));
        for (let k = 1; k <= segs; k++) {
          const t = k / segs;
          out.push({ x: MF.lerp(a.x, b.x, t), y: MF.lerp(a.y, b.y, t) });
        }
      }
      return out;
    }

    // Helper: build a continuous, smooth ribbon BufferGeometry hugging exact terrain height
    function buildRibbonMesh(points, width, yOffset, skirtDepth, material) {
      const dense = resampleCurve(points, 8);
      if (dense.length < 2) return null;
      const hw = width * 0.5;
      const positions = [];
      const indices = [];

      // Each station has 4 vertices for a square channel profile:
      // 0: left bottom skirt, 1: left top, 2: right top, 3: right bottom skirt
      for (let i = 0; i < dense.length; i++) {
        const prev = dense[Math.max(0, i - 1)];
        const curr = dense[i];
        const next = dense[Math.min(dense.length - 1, i + 1)];
        let tx = next.x - prev.x;
        let ty = next.y - prev.y;
        const tlen = Math.hypot(tx, ty) || 1;
        tx /= tlen; ty /= tlen;
        const nx = -ty;
        const ny = tx;

        const lx = curr.x + nx * hw;
        const ly = curr.y + ny * hw;
        const rx = curr.x - nx * hw;
        const ry = curr.y - ny * hw;

        const hl = Math.max(MF.SEA_LEVEL, MF.getElevation(lx, ly));
        const hr = Math.max(MF.SEA_LEVEL, MF.getElevation(rx, ry));
        const hc = Math.max(MF.SEA_LEVEL, MF.getElevation(curr.x, curr.y));
        const topY = (Math.max(hc, (hl + hr) * 0.5) * HEIGHT_SCALE) + yOffset;

        const pl = worldTo3D(lx, ly, 0);
        const pr = worldTo3D(rx, ry, 0);

        positions.push(
          pl.x, topY - skirtDepth, pl.z,
          pl.x, topY,              pl.z,
          pr.x, topY,              pr.z,
          pr.x, topY - skirtDepth, pr.z
        );

        if (i < dense.length - 1) {
          const b = i * 4;
          const n = (i + 1) * 4;
          // Top face (square flat ribbon surface)
          indices.push(b + 1, n + 1, b + 2,  b + 2, n + 1, n + 2);
          // Left side skirt
          indices.push(b + 0, n + 0, b + 1,  b + 1, n + 0, n + 1);
          // Right side skirt
          indices.push(b + 2, n + 2, b + 3,  b + 3, n + 2, n + 3);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      return mesh;
    }

    // 4c. Rivers (smooth, cohesive, thicker square-profile water ribbons sitting in carved bed)
    const riverMat = new THREE.MeshStandardMaterial({
      color: 0x2682d6,
      transparent: true,
      opacity: 0.9,
      roughness: 0.22,
      metalness: 0.14,
      side: THREE.DoubleSide,
    });
    for (const river of s.rivers) {
      if (river.points.length < 2) continue;
      const carve = river.carveDepth || 0.16;
      const yOff = 2.6 + carve * 14; // recessed cleanly relative to carve depth
      const mesh = buildRibbonMesh(river.points, river.width * 1.18, yOff, 12 + carve * 30, riverMat);
      if (mesh) worldGroup.add(mesh);
    }

    // 5. Bridges
    const brMat = new THREE.MeshStandardMaterial({ color: 0xb79a74, roughness: 0.9 });
    for (const br of s.bridges) {
      const bh = Math.max(MF.SEA_LEVEL, MF.getElevation(br.x, br.y) + 0.045);
      const p3 = worldTo3D(br.x, br.y, bh);
      const deck = new THREE.Mesh(boxGeo, brMat);
      deck.scale.set(br.length * ds, 4.5 * ds, br.width * ds);
      deck.position.set(p3.x, p3.y + 4, p3.z);
      deck.rotation.y = -br.angle;
      deck.castShadow = true;
      deck.receiveShadow = true;
      worldGroup.add(deck);
    }

    // 6. Roads (continuous terrain-conforming ribbons — zero floating gaps!)
    for (const road of s.roads) {
      if (road.points.length < 2) continue;
      const q = MF.clamp(road.quality, 0, 100);
      const col = q < 33 ? 0x9b7752 : q < 70 ? 0x8f877b : 0x454341;
      const rMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.95, side: THREE.DoubleSide });
      const mesh = buildRibbonMesh(road.points, road.width, 1.5, 4, rMat);
      if (mesh) worldGroup.add(mesh);
    }
  };

  MF.start3DLoop = function () {
    MF.resize3D();
    try {
      MF.rebuild3DScene();
    } catch (err) {
      console.error('3D rebuild failed:', err);
    }
    const tick = () => {
      if (MF.state.viewMode !== '3d') {
        rafId = null;
        return;
      }
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    if (!rafId) tick();
  };

  MF.stop3DLoop = function () {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
})((window.MapForge = window.MapForge || {}));
