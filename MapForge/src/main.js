(function (MF) {
  'use strict';

  const canvas2d = document.getElementById('canvas-2d');
  const view3d = document.getElementById('view-3d');
  const brushBar = document.getElementById('brush-bar');
  const settingsBar = document.getElementById('brush-settings-bar');
  const hint3d = document.getElementById('hint-3d');
  const view3dBar = document.getElementById('view3d-bar');
  const btn3dMode = document.getElementById('btn-3d-mode');
  const genDrawer = document.getElementById('gen-drawer');
  const btnToggle3D = document.getElementById('btn-toggle-3d');
  const btnToggleGen = document.getElementById('btn-toggle-gen');
  const modalBackdrop = document.getElementById('modal-backdrop');

  let modalScale = 'city';
  let modalWorkflow = 'generative';

  function refreshAll() {
    MF.render2D();
    if (MF.state.viewMode === '3d') {
      MF.rebuild3DScene();
    }
    MF.updateHistoryButtons();
  }

  MF.state.onUpdate = refreshAll;

  // Render dynamic bottom-center horizontal bar for the active brush
  function renderBrushSettings() {
    const tool = MF.state.activeTool;
    const b = MF.state.brush;
    settingsBar.innerHTML = '';

    const addSlider = (label, min, max, step, value, fmt, onChange, parent = settingsBar) => {
      const wrap = document.createElement('div');
      wrap.className = 'setting-item';
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = label;
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = min; inp.max = max; inp.step = step; inp.value = value;
      const val = document.createElement('span');
      val.className = 'setting-val';
      val.textContent = fmt(value);
      inp.addEventListener('input', () => {
        const num = Number(inp.value);
        val.textContent = fmt(num);
        onChange(num);
      });
      inp.addEventListener('wheel', (e) => {
        e.preventDefault();
        const st = Number(inp.step) || 1;
        const dir = e.deltaY < 0 ? 1 : -1;
        const next = MF.clamp(Number(inp.value) + dir * st, Number(inp.min), Number(inp.max));
        inp.value = String(next);
        val.textContent = fmt(next);
        onChange(next);
      }, { passive: false });
      wrap.append(lbl, inp, val);
      parent.appendChild(wrap);
    };

    const addToggle = (label, checked, onChange) => {
      const wrap = document.createElement('label');
      wrap.className = 'setting-item';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = checked;
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = label;
      inp.addEventListener('change', () => onChange(inp.checked));
      wrap.append(inp, lbl);
      settingsBar.appendChild(wrap);
    };

    const addHint = (text) => {
      const el = document.createElement('span');
      el.className = 'setting-hint';
      el.textContent = text;
      settingsBar.appendChild(el);
    };

    if (tool === 'height') {
      const fmtM = (v) => Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}km` : `${v}m`;
      const grid = document.createElement('div');
      grid.className = 'settings-grid-2x2';
      settingsBar.appendChild(grid);
      addSlider('Size', 16, 160, 2, b.height.size, (v) => `${v}`, (v) => { b.height.size = v; }, grid);
      addSlider('Strength', 0.002, 0.04, 0.002, b.height.strength, (v) => v < 0.01 ? `${(v * 100).toFixed(1)}%` : `${Math.round(v * 100)}%`, (v) => { b.height.strength = v; }, grid);
      addSlider('Target', -10000, 10000, 500, b.height.targetHeight, fmtM, (v) => { b.height.targetHeight = v; }, grid);
      addSlider('Alt Target', -10000, 10000, 500, b.height.altTargetHeight, fmtM, (v) => { b.height.altTargetHeight = v; }, grid);
      addToggle('Contours', b.height.contours, (v) => {
        b.height.contours = v;
        MF.state.heightDirty = true;
        MF.render2D();
      });
      addHint('Drag: Target · Alt: Alt Target · Shift: Smooth · F+Move: Size');
    } else if (tool === 'noise') {
      const wrap = document.createElement('div');
      wrap.className = 'setting-item';
      const lbl = document.createElement('span');
      lbl.className = 'setting-label';
      lbl.textContent = 'Biome';
      const sel = document.createElement('select');
      sel.className = 'mf-select';
      [
        ['hills', 'Hills (FBM)'],
        ['wavy', 'Wavy (Beaches)'],
        ['mountains', 'Mountains (Ridged)'],
        ['valleys', 'Valleys (Warped)'],
        ['delta', 'River Delta'],
        ['mesa', 'Mesa / Canyon'],
        ['karst', 'Karst / Domes'],
      ].forEach(([val, text]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = text;
        if (b.noise.mode === val) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', () => { b.noise.mode = sel.value; });
      wrap.append(lbl, sel);
      settingsBar.appendChild(wrap);

      addSlider('Size', 16, 200, 2, b.noise.size, (v) => `${v}`, (v) => { b.noise.size = v; });
      addSlider('Strength', 0.002, 0.04, 0.002, b.noise.strength, (v) => v < 0.01 ? `${(v * 100).toFixed(1)}%` : `${Math.round(v * 100)}%`, (v) => { b.noise.strength = v; });
      addSlider('Detail', 0.3, 3.0, 0.1, b.noise.scale, (v) => `${v.toFixed(1)}×`, (v) => { b.noise.scale = v; });
      addHint('Drag: Spray · Alt: Invert · Shift: Smooth · F+Move: Size');
    } else if (tool === 'wall') {
      addSlider('Thickness', 4, 18, 1, b.wall.thickness, (v) => `${v}px`, (v) => { b.wall.thickness = v; });
      addToggle('Towers', b.wall.towers, (v) => { b.wall.towers = v; });
      addHint('Cross road for auto-Gate');
    } else if (tool === 'river') {
      addSlider('Width', 8, 56, 2, b.river.width, (v) => `${v}px`, (v) => { b.river.width = v; });
      addSlider('Carve', 0.04, 0.28, 0.02, b.river.carveDepth, (v) => `${Math.round(v * 100)}%`, (v) => { b.river.carveDepth = v; });
      addHint('Carves riverbed in 3D & clears buildings');
    } else if (tool === 'road') {
      addSlider('Size', 4, 28, 1, b.road.width, (v) => `${v}px`, (v) => { b.road.width = v; });
      addSlider('Quality', 0, 100, 5, b.road.quality, (v) => {
        if (v <= 10) return `${v}% Dirt`;
        if (v >= 40 && v <= 60) return `${v}% Gravel`;
        if (v >= 90) return `${v}% Asphalt`;
        return `${v}%`;
      }, (v) => { b.road.quality = v; });
      addHint('0% Dirt · 50% Gravel · 100% Asphalt');
    } else if (tool === 'buildings') {
      addSlider('Density', 10, 100, 5, b.buildings.density, (v) => `${v}%`, (v) => { b.buildings.density = v; });
      addSlider('Scale', 0.5, 2.0, 0.1, b.buildings.scale, (v) => `${v.toFixed(1)}×`, (v) => { b.buildings.scale = v; });
      addSlider('Uniformity', 0, 100, 5, b.buildings.uniformity, (v) => `${v}%`, (v) => { b.buildings.uniformity = v; });
      addHint('Draw lasso polygon to populate buildings');
    } else if (tool === 'liquify') {
      addSlider('Radius', 20, 180, 5, b.liquify.radius, (v) => `${v}`, (v) => { b.liquify.radius = v; });
      addSlider('Strength', 0.1, 1.0, 0.05, b.liquify.strength, (v) => `${Math.round(v * 100)}%`, (v) => { b.liquify.strength = v; });
      addHint('Drag to warp strokes & lassos');
    } else if (tool === 'eraser') {
      addSlider('Radius', 8, 80, 2, b.eraser.radius, (v) => `${v}`, (v) => { b.eraser.radius = v; });
      addHint('Touch any stroke or lasso to erase');
    } else if (tool === 'pan') {
      addHint('Drag: Pan · Scroll: Zoom · Space+Drag anytime');
    }
  }

  MF.refreshBrushSettings = renderBrushSettings;

  function setTool(tool) {
    MF.state.activeTool = tool;
    brushBar.querySelectorAll('.brush-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    renderBrushSettings();
    MF.render2D();
  }

  brushBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.brush-btn');
    if (btn && btn.dataset.tool) setTool(btn.dataset.tool);
  });

  // Top-left controls
  document.getElementById('btn-undo').addEventListener('click', () => MF.undo());
  document.getElementById('btn-redo').addEventListener('click', () => MF.redo());
  document.getElementById('btn-fit').addEventListener('click', () => {
    MF.fitCamera();
    MF.render2D();
  });

  // Generative drawer controls
  btnToggleGen.addEventListener('click', () => {
    genDrawer.classList.toggle('hidden');
  });
  document.getElementById('btn-close-gen').addEventListener('click', () => {
    genDrawer.classList.add('hidden');
  });

  const genSeed = document.getElementById('gen-seed');
  const genWalls = document.getElementById('gen-walls');
  const genRiver = document.getElementById('gen-river');
  const genCoast = document.getElementById('gen-coast');
  const genDistricts = document.getElementById('gen-districts');
  const genChaos = document.getElementById('gen-chaos');
  const genSizeGroup = document.getElementById('gen-size-group');

  document.getElementById('btn-rand-seed').addEventListener('click', () => {
    genSeed.value = Math.floor(Math.random() * 999999) + 1;
  });

  genSizeGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-size]');
    if (!btn) return;
    genSizeGroup.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    MF.state.genParams.size = btn.dataset.size;
  });

  genDistricts.addEventListener('input', () => {
    document.getElementById('val-districts').textContent = genDistricts.value;
  });
  genChaos.addEventListener('input', () => {
    document.getElementById('val-chaos').textContent = `${genChaos.value}%`;
  });

  document.getElementById('btn-generate').addEventListener('click', () => {
    MF.pushUndo();
    const activeSizeBtn = genSizeGroup.querySelector('button.active');
    MF.generateCity({
      seed: Number(genSeed.value) || 1337,
      size: activeSizeBtn ? activeSizeBtn.dataset.size : 'city',
      hasWalls: genWalls.checked,
      hasRiver: genRiver.checked,
      hasCoastline: genCoast.checked,
      districtCount: Number(genDistricts.value),
      chaos: Number(genChaos.value) / 100,
    });
    MF.fitCamera();
    refreshAll();
  });

  btn3dMode.addEventListener('click', () => {
    if (MF.state.terrain3DMode === 'stepped') {
      MF.state.terrain3DMode = 'smooth';
      btn3dMode.textContent = 'Smooth (Fast)';
      btn3dMode.classList.remove('active');
    } else {
      MF.state.terrain3DMode = 'stepped';
      btn3dMode.textContent = 'Stepped (36)';
      btn3dMode.classList.add('active');
    }
    MF.rebuild3DScene();
  });

  const ICON_3D = '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>';
  const ICON_2D = '<svg viewBox="0 0 24 24"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6z"/><path d="M9 4v14M15 6v14"/></svg>';

  // Floating beveled tooltip for all icon buttons
  const tooltip = document.getElementById('mf-tooltip');
  const tipTitle = document.getElementById('mf-tip-title');
  const tipDesc = document.getElementById('mf-tip-desc');

  function showTooltip(el) {
    const t = el.dataset.tipTitle;
    if (!t) return;
    tipTitle.textContent = t;
    tipDesc.textContent = el.dataset.tipDesc || '';
    tooltip.classList.remove('hidden');

    const r = el.getBoundingClientRect();
    const tw = tooltip.offsetWidth;
    const th = tooltip.offsetHeight;
    let left = r.left - tw - 10;
    let top = r.top + (r.height - th) * 0.5;
    if (left < 10) left = r.right + 10;
    if (top < 10) top = 10;
    if (top + th > window.innerHeight - 10) top = window.innerHeight - th - 10;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  document.querySelectorAll('[data-tip-title]').forEach((el) => {
    el.addEventListener('mouseenter', () => showTooltip(el));
    el.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));
  });

  // Top-right 2D <-> 3D Toggle
  btnToggle3D.addEventListener('click', () => {
    tooltip.classList.add('hidden');
    if (MF.state.viewMode === '2d') {
      MF.state.viewMode = '3d';
      canvas2d.classList.add('hidden');
      brushBar.classList.add('hidden');
      settingsBar.classList.add('hidden');
      genDrawer.classList.add('hidden');
      view3d.classList.remove('hidden');
      hint3d.classList.remove('hidden');
      view3dBar.classList.remove('hidden');
      btnToggle3D.innerHTML = ICON_2D;
      btnToggle3D.dataset.tipTitle = 'Back to 2D';
      btnToggle3D.dataset.tipDesc = 'Return to 2D map editor';
      MF.start3DLoop();
    } else {
      MF.state.viewMode = '2d';
      MF.stop3DLoop();
      view3d.classList.add('hidden');
      hint3d.classList.add('hidden');
      view3dBar.classList.add('hidden');
      canvas2d.classList.remove('hidden');
      brushBar.classList.remove('hidden');
      settingsBar.classList.remove('hidden');
      btnToggle3D.innerHTML = ICON_3D;
      btnToggle3D.dataset.tipTitle = 'View in 3D';
      btnToggle3D.dataset.tipDesc = 'Switch to 3D topographic view';
      MF.resize2D();
      MF.render2D();
    }
  });

  // Create New World Modal
  document.getElementById('btn-new-world').addEventListener('click', () => {
    modalBackdrop.classList.remove('hidden');
  });
  document.getElementById('btn-modal-cancel').addEventListener('click', () => {
    modalBackdrop.classList.add('hidden');
  });

  const modalX = document.getElementById('modal-x-slider');
  const modalY = document.getElementById('modal-y-slider');
  const modalXLabel = document.getElementById('modal-x-label');
  const modalYLabel = document.getElementById('modal-y-label');

  // Logarithmic slider 0..100 -> 0.2 km .. 1000 km
  function sliderToKm(val) {
    const t = Number(val) / 100;
    const km = 0.2 * Math.pow(5000, t);
    return km < 1 ? Number(km.toFixed(2)) : km < 10 ? Number(km.toFixed(1)) : Math.round(km);
  }

  function kmToSlider(km) {
    const t = Math.log(MF.clamp(km, 0.2, 1000) / 0.2) / Math.log(5000);
    return Math.round(t * 100);
  }

  function formatKm(km) {
    return km < 1 ? `${Math.round(km * 1000)} m` : `${km} km`;
  }

  function syncModalSliders() {
    const x = sliderToKm(modalX.value);
    const y = sliderToKm(modalY.value);
    modalXLabel.textContent = formatKm(x);
    modalYLabel.textContent = formatKm(y);
    const maxKm = Math.max(x, y);
    modalScale = maxKm <= 0.6 ? 'village' : maxKm <= 1.6 ? 'town' : 'city';
  }

  modalX.addEventListener('input', () => {
    const x = sliderToKm(modalX.value);
    let y = sliderToKm(modalY.value);
    if (x > y * 3) modalY.value = String(kmToSlider(x / 3));
    else if (y > x * 3) modalY.value = String(kmToSlider(x * 3));
    syncModalSliders();
  });

  modalY.addEventListener('input', () => {
    const y = sliderToKm(modalY.value);
    let x = sliderToKm(modalX.value);
    if (y > x * 3) modalX.value = String(kmToSlider(y / 3));
    else if (x > y * 3) modalX.value = String(kmToSlider(y * 3));
    syncModalSliders();
  });

  document.getElementById('modal-workflow-group').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-wf]');
    if (!btn) return;
    modalWorkflow = btn.dataset.wf;
    e.currentTarget.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
  });

  document.getElementById('btn-modal-create').addEventListener('click', () => {
    MF.pushUndo();
    const kmX = sliderToKm(modalX.value);
    const kmY = sliderToKm(modalY.value);
    MF.state.workflow = modalWorkflow;
    MF.state.sizeKm = { x: kmX, y: kmY };
    MF.setWorldDimensions(kmX, kmY);
    MF.state.genParams.size = modalScale;
    genSizeGroup.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.size === modalScale));

    if (modalWorkflow === 'generative') {
      genSeed.value = Math.floor(Math.random() * 999999) + 1;
      MF.generateCity({ seed: Number(genSeed.value), size: modalScale });
      genDrawer.classList.remove('hidden');
    } else {
      MF.clearMap(modalScale);
      genDrawer.classList.add('hidden');
    }
    MF.fitCamera();
    modalBackdrop.classList.add('hidden');
    refreshAll();
  });

  // Boot sequence
  MF.initRender2D(canvas2d);
  MF.initBrushes(canvas2d);
  MF.initRender3D(view3d);

  const loaded = MF.tryLoadSave();
  if (!loaded) {
    MF.generateCity();
  }
  MF.fitCamera();
  renderBrushSettings();
  MF.updateHistoryButtons();
  MF.render2D();
})((window.MapForge = window.MapForge || {}));
