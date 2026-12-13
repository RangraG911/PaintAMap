# MapForge — Design Bible & TODO

> **Status**: Planning / `/grill-me` Specification  
> **Reference**: Watabou's Medieval Fantasy City Generator (`city-generator.html`)

---

## 1. Foundation & Stack
- **Location**: `C:\Users\Puck\Documents\MapForge`
- **Tech Stack**: Standalone Web App — **Vite + TypeScript + HTML5 Canvas (2D) + Three.js (3D)**.
- **Phase 1 Scope**: Focus strictly on **City / Village** scale first. (World/Country scales, exports, and procedural city/district names deferred to later).
- **Safety & QoL**: `Ctrl+Z` (Undo), `Ctrl+Shift+Z` (Redo), and full automatic saving to `localStorage`.

---

## 2. Game / App Flow & Workflow Switching
- **Create New World**: Two `X` and `Y` sliders (`0.2 km` to `10,000 km`, snapping to `Village`, `Town`, `City`, `State`, `Country`, `Continent`, `Entire World` — no raw km numbers on ticks) with `3:1` to `1:3` aspect ratio clamping + starting Workflow (`Generative` or `Sandbox`).
- **Tool Gating**: For `size >= State`, only the **Height Brush** (and Pan) remain active; all other brushes grey out.
- **3D Engine**: Custom **GPU GLSL Shader** rendering 36 crisp stepped Spectral contour bands at 0 ms rebuild and 60 FPS.
- **Generative Mode**:
  - Classic Watabou+ controls: `Seed`, `Size (Village / Town / City)`, `Walls (Toggle)`, `River (Toggle)`, `Coastline (Toggle)`, `District Count / Organic Chaos`, and `Generate` button.
  - Output is converted directly into editable strokes, lassos, and heightmap.
- **Sandbox Mode**:
  - Draw/paint everything by hand using the brush suite.
- **Workflow Switching**:
  - **Full Destructive Regenerate**: Switching to Generative and hitting `Generate` overwrites the map; switching to Sandbox lets you edit/draw on the generated map (or a blank canvas) without overwriting.

---

## 3. UI Layout & Watabou Aesthetic
- **Visual Style**: Watabou-inspired parchment & ink aesthetic, matching Watabou's typography and clean minimal UI (no generic AI-slop gradients/glassmorphism).
- **Color Palette**: `#311e0f` (ink dark), `#d1ae8d` (warm tan), `#f4e4c9` (parchment cream), `#838562` (muted sage), `#525032` (deep olive).
- **Shape Language**: **Beveled rectangles only** — zero rounded corners (use chamfered 45° corners).
- **Right Vertical Bar**: All Brushes (`Height`, `Wall`, `River`, `Road/Path`, `Buildings Lasso`, `Liquify`, `Eraser`).
- **Bottom-Center Horizontal Bar**: Settings for the currently active brush.
- **Top-Right Button**: **"View in 3D"** (switches to 3D orbit view; **"Back"** returns to 2D editor).
- **3D Visual Style**: Topographic Heatmap 3D — vivid blue/green/yellow/red topographic colors on the 3D terrain mesh with simple grey/white extruded building blocks.

---

## 5. Multi-Resolution LOD & Dynamic Zoom Architecture (Locked)
- **Sparse Chunk Overlay**: Fast global grid for oceans/continents + on-demand high-res local detail chunks allocated only where you zoom in and sculpt/build (tiny RAM & `localStorage` footprint).
- **Dynamic Brush Unlocking**: On macro maps (`State` → `Entire World`), zooming down to `City / Town / Village` level automatically unlocks `Wall`, `River`, `Road`, `Buildings`, `Liquify`, and `Eraser`.
- **Hybrid Auto-Normalize Colors (Land-Aware)**: Water below sea level always stays blue/teal; above sea level, zooming to `City / Village` remaps green → yellow → coral → red to the visible viewport's local `[minLand, maxLand]` (or `+1,000 m` span) with auto-subdividing vector contour lines.
- **Viewport-Scoped 3D View**: Clicking **View in 3D** renders the exact region currently inside your 2D viewport at full LOD detail. **`Stepped` mode always dynamically generates 36 elevation levels** across the active viewport range at every zoom (`State`, `Country`, `City`, `Village`).

## 4. Brush Specifications
1. **Height Brush (Topographic Heightmap)**:
   - Starts flat green (just above sea level).
   - Hypsometric color ramp: Vivid, full-saturated topographic colors — Deep Blue (deep ocean) $\rightarrow$ Green (lowlands) $\rightarrow$ Yellow/Ochre $\rightarrow$ Red (mountain peaks) + toggleable contour lines.
   - Draw to raise height; **hold `Alt`** to carve/lower height; **hold `Shift`** to smooth height differences.
2. **Wall / River / Road Brushes**:
   - Freehand strokes smoothed into crisp ink paths; all brushes expose `Size` and custom parameters in the bottom-middle bar.
   - **Road Brush**: Single unified road brush with `Size` and `Quality` (`0%` dirt $\rightarrow$ `50%` gravel $\rightarrow$ `100%` asphalt, with blended patches in between).
   - **Snapping**: Wall and Road strokes snap together with a **Gate**; bridges auto-place where roads cross rivers.
   - **River Carving**: River strokes automatically dig a shallow riverbed into the 3D heightmap.
3. **Buildings Lasso Brush**:
   - Bottom-bar settings: `Density`, `Scale`, `Uniformity` (rotation jitter).
   - Draw a lasso polygon $\rightarrow$ procedurally generates buildings inside the area.
   - Multiple lassoed areas combine to form a city.
   - **Cross-Brush & Terrain Interaction**: Drawing a `River` or `Road` stroke through a lassoed area automatically clears/adjusts buildings along that path. Buildings also skip deep water (blue) and extreme cliff slopes, using stepped foundations in 3D.
4. **Liquify Tool**:
   - Warps and adjusts existing strokes (walls, rivers, roads, paths) after they are drawn.
5. **Eraser Brush**:
   - Any stroke or lassoed region touched by the eraser is erased/carved from any brush layer.
