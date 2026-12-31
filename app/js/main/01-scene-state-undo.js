// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// web3dgis prototype v0.4: main application.
//
// Coordinate frames
//   ABSOLUTE: project CRS (EPSG:32635 + EGM2008 heights), float64. Used in the project
//             file, the database, pop-ups and measurements shown to the user.
//   LOCAL:    absolute minus the site origin. Used for everything the GPU sees, so
//             float32 keeps sub-millimetre precision. Z is up (GIS convention).

import { writeGeoTiff } from './tiffwrite.js';
import { readShapefile } from './shapefile.js';
import { openGeoPackage, readGeoPackageLayer } from './gpkg.js';
import { parseCSV, pointsFromRows } from './csvpoints.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { ModelManager, clusterBox } from './modelmanager.js';
// (tiled 3D models are planned for a later release: see main/10d-no-tiled-models.js)
import { api, busy } from './api.js';
import { pickMesh, pickPoint, pickLine } from './picking.js';
import { cacheStats, cacheClear, cacheTrim } from './cachestore.js';
import * as SC from './scatter.js';
import { newProject, validate } from './project.js';
import { popupExtrasHTML, popupTitle, renderTemplate, relatedHTML, recordName } from './popup.js';
import { heightSampler } from './drape.js';
import { heightFieldVolume, polygonArea, inPolygon, stackedVolumes } from './volume.js';
import { DEFAULT_NAMING, nameParam, keyContext, trenchCode, describeModel } from './modelnames.js';
import { createProjectLock } from './projectlock.js';
import { projectText } from './fsaccess.js';
import { needCrs, loadCrsBook, crsBookLoaded, isBuiltInCrs, findCrs, crsCaution, utmCodeFor, crsFromPrjWithBook } from './proj.js';   // any projected grid, not only UTM and the Greek Grid
import { setAccessPictureHost, safeName } from './accessdb.js';   // pictures kept inside an Access database (20a)
import { hasFSA, scanHandle, scanFileList, noFolder, rememberHandle, recallHandle,
         ensurePermission, OUTPUT_DIR, copyIntoFolder, linkFolder, linkParent, scanModelFolders, recallLinkedHandle, relinkHandle, writeSidecar, readSidecar } from './fsaccess.js';
import { colourBy, fieldNames } from './ctxcolour.js';
import { defaultStyle, classify, colorOf, RAMPS, PALETTE, rampColor, demColor, DEM_PALETTE_NAMES, demGradientCss, graduatedClasses, BREAK_METHODS, BREAK_PRESETS, presetFor, presetClasses, fmtNum, imageOf, pictureFromFile } from './symbology.js';
import { buildFillMesh, buildDots } from './fills.js';
import { makeCut, makePlanCut, applyCuts, exportCroppedOBJ } from './crop.js';
import { keptIndex } from './cutmath.js';
import { edgesFrom, checkDirection, layout, spaceEdges, reduce, suggestSpaces, isStructure } from './harris.js';
import { initGallery, loadObjects, showGallery, openObject, objectsByFind } from './gallery.js';
import { Labels } from './labels.js';
import { patchMaterial } from './recess.js';
import { registerGallery, initAppPanels } from './panels.js';
import * as RECON from './recon.js';
import { initArchitecture, resetArchitecture, renderArchitecturePane, openArchitecture, showArchTab, startPictures, updateAttribution, attributionText, knownPhaseColour } from './architecture.js';
import { initMicro, resetMicro, rebuildSlabs, renderPlacePane, showMicroTab, slabMeshes, slabMenu, fitClick, fitting, placeNew, openPlace } from './micro.js';
import { sectionProfiles, sectionBands } from './sectionfill.js';
import { AlignView, solveAlignment, localMatrix, parseKnownPoints } from './align.js';
import { readRaster, demHeightAt, warpRaster } from './raster.js';
import { createTasks, calc } from './taskbar.js';
import { lineOfSight, seenStretches } from './viewshed.js';
import * as RL from './relief.js';
import { rasterInfoHTML } from './rasterinfo.js';
import * as FC from './fieldcalc.js';
import * as G from './geotools.js';
import { solveWarp, solveGeoref, GEOREF_METHODS, georefMethod, composeAffine, affineParts, worldFileNumbers, worldFileText, worldFileExt, manualAffine, makeXform, applyToFeatures, describeXform } from './xform.js';
import { crsFromEpsg, projectGeographic, toGeographic } from './proj.js';
import { createNavigator } from './navigator.js';
import { createScaleBar } from './scalebar.js';
import { initPalette } from './palette.js';
import * as VX from './vectorexport.js';
import { zipEntries } from './tablelib.js';
import { initCharts, showChartsTab, chartsDrawn, chartsState, chartSources, bulkRowsFor, areaNameOfTrench as chartAreaOfTrench, place as chartPlace } from './chartstab.js';
import { LEVELS as LS_LEVELS, buildAttestations as lsBuildAttestations, groupPlaces as lsGroupPlaces, phasesOf as lsPhasesOf, kindsOf as lsKindsOf, distribution as lsDistribution,
         comparePlaces as lsComparePlaces, neighbours as lsNeighbours, middleOf as lsMiddleOf, meanOf as lsMeanOf, placePositions as lsPlacePositions, distributionFeatures as lsDistributionFeatures,
         refLink as lsRefLink, guessSiteColumns as lsGuessSiteColumns, markSites as lsMarkSitesFn, SITE_WITH as LS_SITE_WITH, SITE_WITHOUT as LS_SITE_WITHOUT, SITE_COLOURS as LS_SITE_COLOURS } from './landscape.js';
import { TERRAIN as LS_TERRAIN, loadTerrain as lsLoadTerrain, forgetTiles as lsForgetTiles, lonLatBox } from './terraintiles.js';
import { TERRAIN_SAMPLES, IMAGE_TILE, tileLon, tileLat, tileBounds, boxesOverlap, tileKey, tileMetres, shallowestLevel, deepestLevel, decodeTerrarium, demHeightsFor, parentOf, tilesCovering, selectTiles, drawSet, texelPixels, LruCache } from './ikaros/tiles.js';   // IKAROS rasters as tiles (10c)
import { findSources, splitContext } from './datalinks.js';
import { photosOf } from './photoreg.js';                               // photo register: which photos belong to a context or a find
import { setPhotoHost, registerPhotos, previewURL, fullURL, canShow, forgetPhotoFiles, addPhotoFiles } from './photostore.js';   // ... and where their files are
import { loadContexts as loadLinkContexts } from './linkui.js';
import { initCorr, showCorrTab, corrState } from './corrtab.js';
import { initPlansStudio, openPlansStudio, plansState } from './plansstudio.js';
import { initOldStudio, openOldStudio, closeOldStudio, oldStudioState } from './oldstudio.js';
import { startWorldPick } from './worldpick.js';
import { initDraggablePopups } from './dragpop.js';
import { initTicks, tickDefer, flushTicks, ticksState } from './ticks.js';
import { initLassoPane, renderLassoPane, runLasso, lassoState, lassoHas, lassoClear, lassoLayerData, lassoExported, lassoMarkExported } from './lassopane.js';
import { toGeoPackage } from './gpkgwrite.js';
import * as AP from './archivepack.js';
import { vertexDensity, nearestNeighbourMedian } from './heatmap.js';
import { pageMm, defaultLayout, setPage, newItem, drawLayout, hitTest, jpegsToPdf, fillText, ensurePages, addPage, pageItems, mapZoom, mapPan, mapTurn, mapPlan } from './layout.js';
import { installSaveDialog, askSave, setAskSave } from './savedialog.js';
import { installDescribe } from './describe.js';
import { installSlow } from './slow.js';
import { snapToSegments, screenSegments } from './snap.js';
import { installProfileDialog } from './profiledlg.js';
import { renderTablesPane } from './tablespane.js';
import { suggestLinks } from './localdb.js';
import { tableBlocksHTML, rowsForModelKey } from './tablerecord.js';
import { planJoin, applyJoin, describePlan } from './tablejoin.js';
import { testConditions, tableRowsMatching, modelKeysFor } from './tablequery.js';
import { polylinesOf } from './profileseries.js';
import { initFieldPack, openFieldDialog } from './fieldpack.js';
import { initRelinkWizard, openRelinkWizard } from './relinkwizard.js';
import { wordsFormHTML, fillWordsForm, readWordsForm } from './words.js';   // your own words (kept in the project file): the form in Settings, the New project box and Describe my tables
import { profile, T, TW, applyProfile, say, setTerms, baseTerms } from './profile.js';   // the installation's name, logos and words ([profile] in config.toml)
applyProfile();
// Partner logos are optional (not in the public repository until their owners agree):
// an image that does not load is hidden, and a logo badge left empty disappears too.
for (const img of document.querySelectorAll('.org-logo img, .start-logos img, .login-logos img')) {
  const gone = () => { img.hidden = true; const b = img.closest('.org-logo'); if (b) b.hidden = true; };
  if (img.complete && !img.naturalWidth) gone(); else img.addEventListener('error', gone);
}

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------
const canvas = $('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true,
  // Stacked strata a few cm apart z-fight at distance with a normal depth buffer.
  logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio((() => { try { return localStorage.getItem('naucrate.light') === '1'; } catch { return false; } })() ? 1 : Math.min(window.devicePixelRatio, 2));
renderer.clippingPlanes = [];

const scene = new THREE.Scene();
/** Reconstructions built in the Architecture tab (recipes in project.architecture.builds), shown on the site at their own transparency (default 60 %). */
const buildsG = new THREE.Group(); buildsG.name = 'reconstruction builds'; scene.add(buildsG);
function drawSiteBuilds() {
  for (const g of [...buildsG.children]) { buildsG.remove(g); RECON.disposeGroup(g); }
  for (const b of project?.architecture?.builds || []) if (b.site && !b.hidden) buildsG.add(RECON.buildGroup(b, b.opacity ?? 0.6));
  requestRender();
}
const darkMode = matchMedia('(prefers-color-scheme: dark)');
// 3D background: white unless the user picked another colour in Settings (a viewing preference of this computer, all projects)
const bgPref = () => { try { return localStorage.getItem('web3dgis.bg') || '#ffffff'; } catch { return '#ffffff'; } };
const setBg = () => { scene.background = new THREE.Color(bgPref()); };
const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 50000);
camera.up.set(0, 0, 1);
camera.position.set(20, -20, 20);
const controls = new OrbitControls(camera, canvas);
controls.zoomToCursor = true;
controls.screenSpacePanning = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(-0.5, -0.8, 1.2);
scene.add(sun);
const world = new THREE.Group();          // models (local frame)
let targetHover = null;                   // Align targets: { pos, pts } for the name-on-hover test
let targetsOn = false;                    // Align → known points: temporary target dots shown
const overlay = new THREE.Group();        // query points, measurements, section lines
let xfDrag = null, xfPick = null, xfMarks = null;   // Georeference (part 10): a layer being dragged by hand, control points being clicked, their marks; here because panes are opened before part 10 is read
scene.add(world, overlay);
// IKAROS raster tiles (10c). Declared here, not in 10c, because the first frame is drawn while this part runs, before
// 10c's declarations exist, and renderFrame's syncRasterTiles reads tileStates.
const tileGroup = new THREE.Group(); tileGroup.name = 'raster tiles'; scene.add(tileGroup);
const tileStates = new Map();             // raster id -> state (see tileState in 10c)
const ikModelGroup = new THREE.Group(); ikModelGroup.name = 'tiled models'; scene.add(ikModelGroup);
const ikModelRT = new Map();              // IKAROS model uuid -> { m, tiles, frame, error } (see 10d)
// Drawn after the main scene WITHOUT the section's clipping planes: the section's A/B
// markers, context fills and surface lines (which lie on the cut and must not be cut).
const sectionScene = new THREE.Scene();
let alignView = null;                     // Edit → Align split view (set up below)
// Labels can be dragged; moved positions are saved in the project (absolute coordinates).
const labels = new Labels(document.getElementById('labels'), camera, canvas, {
  onMove: (id, pos) => {
    if (!project || !id) return;
    const m = ((project.labels ||= {}).moved ||= {});
    if (pos) m[id] = toAbs(pos); else delete m[id];
    markDirty(); requestRender();
  },
});
/** A label item at `pos`, or where the user dragged it (with a leader line to `pos`). */
function labelItem(id, pos, text, style, plane) {
  const m = project?.labels?.moved?.[id];
  return m && manager.origin ? { id, pos: toLocal(m), anchor: pos, text, style, plane }
                             : { id, pos, text, style, plane };
}

setBg();
darkMode.addEventListener('change', () => { setBg(); requestRender(); });

let treeGroup = 'project';         // 'project' (project > area) or 'area' (area > project, newest first); a viewing choice kept in this browser
try { if (localStorage.getItem('web3dgis.treeGroup') === 'area') treeGroup = 'area'; } catch { /* private */ }
const settings = { maxTex: 2048, budgetMB: 1500, visibleMB: 2000, visibleAuto: true, maxTris: 6000000, shade: false, modelCache: true, cacheMB: 6000, drapeFlat: true, drapeDem: true };
// ---- Light mode (this computer only) -------------------------------------------------------------------------
// A slower computer (laptop, no graphics card in use, little memory) gets lower texture size, memory and triangle limits and a plain
// pixel grid. It is kept in this browser (localStorage), NOT in the project, so a colleague's project is not made lighter for everybody:
// the project keeps its own four values (lightKept) and writes those back when it is saved.
// "Models in memory": how much may be loaded at once before further models wait. It guards against the browser tab dying, but
// the right value depends on the computer, not on the project. So by default it is AUTOMATIC (settings.visibleAuto): each
// computer works out its own from the memory the browser reports. That report stops at 8 GB (navigator.deviceMemory never says
// more, by design), so a computer with 32 or 64 GB is treated like one with 8: there the limit can be raised by hand, or
// switched off (0 = no limit, kept as NO_LIMIT). Before 0.9.52 every computer had 2000 MB, which holds only one or two models
// loaded at full resolution (a 16384-pixel texture alone is about 1400 MB).
const NO_LIMIT = 999999;
const autoVisibleMB = () => { if (globalThis.__autoVisibleMB) return globalThis.__autoVisibleMB;       // tests: a tiny limit, to see models held back
  const g = navigator.deviceMemory || 4; return g >= 8 ? 8000 : g >= 4 ? 4000 : 2000; };
function applyAutoMemory() {
  if (settings.visibleAuto) settings.visibleMB = autoVisibleMB();
}
const LIGHT = { maxTex: 1024, visibleMB: 1000, budgetMB: 500, maxTris: 2000000 };
let lightKept = null;
const lightPref = () => { try { return localStorage.getItem('naucrate.light') === '1'; } catch { return false; } };
function lightApply() {
  lightKept = Object.fromEntries(Object.keys(LIGHT).map(k => [k, settings[k]]));
  settings.maxTex = Math.min(settings.maxTex || LIGHT.maxTex, LIGHT.maxTex);
  settings.visibleMB = Math.min(settings.visibleMB || LIGHT.visibleMB, LIGHT.visibleMB);
  settings.budgetMB = Math.min(settings.budgetMB ?? LIGHT.budgetMB, LIGHT.budgetMB);
  settings.maxTris = settings.maxTris ? Math.min(settings.maxTris, LIGHT.maxTris) : LIGHT.maxTris;
}
function lightRelease() { if (lightKept) Object.assign(settings, lightKept); lightKept = null; }
const manager = new ModelManager(world, settings);
manager.gpuMaxTex = Math.min(renderer.capabilities.maxTextureSize || 8192, 16384);   // largest texture the graphics card can hold
manager.isFullRes = (p) => (project?.fullRes || []).includes(p);          // models chosen for full texture and triangle detail (right-click -> Load full resolution)
manager.materialHook = patchMaterial;          // recess (micromorphology blocks): the model is hidden inside their boxes

// the editable crop selection (lasso or context polygon): see 'The editable selection' below
let alignSaveNote = '', alignSaveBad = false;   // result of the last alignment save (Align pane)
const ed = { kind: null, rings: [], hist: [], ctx: null, title: '' };
// Render on demand: nothing is drawn while nothing changes (quiet GPU, cool laptop).
let needsRender = true;
function requestRender() { needsRender = true; }
// While a batch of models streams in, every finished model would trigger a redraw.
// With hundreds of models that wastes the CPU/GPU time the loader needs, so load
// progress refreshes the view at most every 400 ms. User interaction stays instant.
let loadRenderTimer = null;
function requestLoadRender() {
  if (loadRenderTimer) return;
  loadRenderTimer = setTimeout(() => { loadRenderTimer = null; needsRender = true; }, 400);
}
controls.addEventListener('change', requestRender);
// The far limit of the view follows the zoom. It was fixed at 50 km, which is plenty for a site and cut off everything at
// landscape scale (a regional terrain, sites across an island group simply vanished when zoomed out). It is never less
// than 50 km, so nothing changes at site scale; the depth buffer is logarithmic, so a far limit this large costs no
// precision close up.
function fitFarToView() {
  const d = camera.position.distanceTo(controls.target), far = Math.max(50000, d * 40);
  if (Math.abs(camera.far - far) > camera.far * 0.2) { camera.far = far; camera.updateProjectionMatrix(); }
}
controls.addEventListener('change', fitFarToView);
// Markers that keep their size on screen (a layer's screenSize, in pixels: sites on a map of a wide area) are resized when
// the view moves; once per frame at most.
let screenMarkersDue = false;
controls.addEventListener('change', () => { if (screenMarkersDue) return; screenMarkersDue = true; requestAnimationFrame(() => { screenMarkersDue = false; rescaleScreenMarkers(); }); });
// Orientation navigator (bottom right of the 3D view): compass ring, orbit disc, pan arrows, zoom
const navigator3d = createNavigator($('viewport'), camera, controls, () => requestRender());
const scaleBar3d = createScaleBar($('viewport'), camera, controls, canvas);   // the scale bar of the 3D view
// Which scale bar is shown. With a section open, the section's own tick box decides, and the bar is true on the
// section face. Otherwise the bar of the ordinary view is shown, unless it is switched off in Settings (kept per computer,
// like the background colour, because it is a matter of how one likes to work and not a part of the project).
function scaleBarPref() { try { return localStorage.getItem('web3dgis.scalebar') !== 'off'; } catch { return true; } }
function syncScaleBar() {
  const S = project?.section;
  scaleBar3d.setRough(!S);
  scaleBar3d.setOn(S ? S.scaleBar !== false : !!project && scaleBarPref());   // no project, nothing to measure
}
// Detail by distance (modelmanager.updateLod): re-checked when the view stops moving for a moment,
// and again while new coarse versions are still being made (two per pass, so nothing stalls)
let lodTimer = null;
function scheduleLod(delay = 150) {
  clearTimeout(lodTimer);
  lodTimer = setTimeout(() => {
    const { built, swapped } = manager.updateLod(camera, canvas.clientHeight || 800);
    if (swapped) { requestRender(); updateStatus(); }       // nothing changed: no redraw (keeps the view still)
    if (built) scheduleLod(30);
  }, delay);
}
controls.addEventListener('change', () => scheduleLod());
manager.addEventListener('change', () => scheduleLod(400));
(function loop() {
  requestAnimationFrame(loop);
  if (!needsRender) return;
  needsRender = false;
  renderFrame();
})();
function renderFrame() {
  if (alignView?.active) { alignView.render(); return; }
  syncRasterTiles();                 // IKAROS raster tiles follow their raster's switch and opacity (10c)
  syncIkModels();                    // IKAROS models choose their tiles for this view (10d)
  renderer.render(scene, camera);
  if (sectionScene.children.length) {
    const clip = renderer.clippingPlanes, ac = renderer.autoClear;
    renderer.clippingPlanes = []; renderer.autoClear = false;
    renderer.render(sectionScene, camera);
    renderer.clippingPlanes = clip; renderer.autoClear = ac;
  }
  labels.update();
  if (ed.kind === 'plan') lassoSvg();       // a plan-view selection follows the camera
}
new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
  requestRender();
}).observe(canvas);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let folder = null;
let project = null;
let dirty = false;
let firstFrameDone = false;
let autoFramedOnce = false;
let dbLayers = [];
const queryRuntime = new Map();   // query id -> { mesh, lines, local[], segLocal, features, keys, error }

function markDirty() {
  if (!project) return;
  dirty = true;
  document.title = `• ${project.name} — Naucrate GIS`;
  showSavedStamp();
  scheduleAutosave();
  undoTrack();
}
// ---------------------------------------------------------------------------
// Undo / redo of PROJECT DATA (Ctrl+Z / Ctrl+Y): layers and the shapes kept in the project, layouts, Sections
// records, bulk-find settings and the project's own words. Method: after each change (markDirty, 0.5 s settled) the data is written out
// as text and compared with the last state; a different one goes onto the undo list (30 steps). Undo puts the
// earlier text back into the project and rebuilds only the layers that differ. NOT covered: loading or moving
// models, the camera, Settings, the Edit tab, geometry editing, Architecture and the layout editor (those keep
// their own Ctrl+Z).
// ---------------------------------------------------------------------------
// THE PROJECT'S GRID, asked in one place.
//   projCrs()    the EPSG code everything is shown and measured in; 0 for a project with NO coordinate system.
//   A project with no coordinate system (project.noCrs, its crs kept as 0) is a site grid in metres that is not tied
//   to the Earth: a site surveyed from an arbitrary peg, or models that were never georeferenced. Everything that only
//   needs metres works (measuring, sections, volumes, the scale bar, the database when its tables carry the same
//   numbers). What needs to know WHERE on Earth the site is cannot: web maps and terrain, GPS points and layers in
//   longitude and latitude, reprojecting a layer or a model from another system. Each of those says so (noCrsSay).
//   Code 0 is also what the server takes as "give the shapes as they are stored", so the database layers need nothing more.
const projCrs = () => (project?.noCrs ? 0 : (+project?.crs || 32635));
/** The table of grids, read when data in some other grid may be met (an import, a reprojection). Never throws. */
const crsBook = () => loadCrsBook().catch(() => 0);
const crsText = (code = projCrs()) => (code ? `EPSG:${code}` : 'no coordinate system (site grid in metres)');
const noCrsSay = (what) => `${what} needs to know where on Earth the site is, and this project has no coordinate system. Give it one under Settings, Project coordinate system.`;
const UNDO_KEYS = ['queries', 'localLayers', 'layouts', 'micro', 'bulk', 'words'];      // words: the project's own words (words.js)
const undoSt = { past: [], future: [], last: null, proj: null, t0: 0, timer: null, busy: false };
const undoEmpty = (v) => v === undefined || (Array.isArray(v) ? !v.length : v && typeof v === 'object' && !Object.keys(v).length && true);
function undoSerial() { const o = {}; for (const k of UNDO_KEYS) if (!undoEmpty(project[k])) o[k] = project[k]; return JSON.stringify(o); }   // a list that is only empty because it was never used is the same as none
function undoBaseline() { try { undoSt.proj = project; undoSt.past = []; undoSt.future = []; undoSt.last = undoSerial(); undoSt.t0 = Date.now(); } catch { undoSt.last = null; } }
function undoTrack() {
  clearTimeout(undoSt.timer);
  undoSt.timer = setTimeout(() => {
    if (!project || undoSt.busy) return;
    if (undoSt.proj !== project || undoSt.last === null) { undoBaseline(); return; }
    let s; try { s = undoSerial(); } catch { return; }
    if (s === undoSt.last) return;
    if (!undoSt.past.length && Date.now() - undoSt.t0 < 1000) { undoSt.last = s; return; }   // the project settling after it opened is not an edit
    if (s.length > 80e6) { undoSt.past = []; undoSt.future = []; undoSt.last = s; return; }  // too big to keep copies of
    undoSt.past.push(undoSt.last); if (undoSt.past.length > 30) undoSt.past.shift();
    undoSt.future = []; undoSt.last = s;
  }, 500);
}
const setInPlace = (dst, src) => { if (Array.isArray(dst)) dst.splice(0, dst.length, ...src); else { for (const k of Object.keys(dst)) delete dst[k]; Object.assign(dst, src); } };
async function undoStep(dir) {
  if (!project || undoSt.busy) return;
  clearTimeout(undoSt.timer);
  try { const s = undoSerial(); if (undoSt.last !== null && s !== undoSt.last) { undoSt.past.push(undoSt.last); undoSt.future = []; undoSt.last = s; } } catch { /* keep going */ }
  const from = dir < 0 ? undoSt.past : undoSt.future, to = dir < 0 ? undoSt.future : undoSt.past;
  if (!from.length) { toast(dir < 0 ? 'Nothing to undo' : 'Nothing to redo'); return; }
  undoSt.busy = true;
  try {
    const curText = undoSerial(), target = from.pop(); to.push(curText);
    const old = JSON.parse(curText), nw = JSON.parse(target);
    for (const k of UNDO_KEYS) {
      // a list that was empty then is not in the saved text: empty it, do not remove it (the rest of the program
      // expects project.queries and the others to exist; removing them broke the Landscape pane after an undo)
      if (nw[k] === undefined) { if (project[k] && typeof project[k] === 'object') setInPlace(project[k], Array.isArray(project[k]) ? [] : {}); else delete project[k]; }
      else if (project[k] && typeof project[k] === typeof nw[k]) setInPlace(project[k], nw[k]);
      else project[k] = nw[k];
    }
    undoSt.last = target;
    const oldQ = new Map((old.queries || []).map(q => [q.id, q])), newIds = new Set((project.queries || []).map(q => q.id));
    for (const id of oldQ.keys()) if (!newIds.has(id)) { disposeRuntime(queryRuntime.get(id)); queryRuntime.delete(id); }
    let n = 0;
    for (const q of project.queries || []) {
      const o = oldQ.get(q.id);
      const same = o && JSON.stringify(o) === JSON.stringify(q) && (!q.local || JSON.stringify(old.localLayers?.[q.id]) === JSON.stringify(project.localLayers?.[q.id]));
      if (!same) { n++; await runQuery(q).catch(() => {}); }
    }
    if (JSON.stringify(old.words || {}) !== JSON.stringify(project.words || {})) setTerms({ ...baseTerms, ...(project.words || {}) });   // the words that were in use then
    if (JSON.stringify(old.bulk || null) !== JSON.stringify(project.bulk || null)) await rebuildBulkLayers(true).catch(() => {});
    undoSt.last = undoSerial();                                  // the layers rebuilding may add working fields: that is not a new step
    markDirty(); clearTimeout(undoSt.timer);                    // it is a change to the saved file, but not a new undo step
    renderQueries(); applyModelQueries(); renderExportLayers(); renderGeotoolsPane(); renderDrawPane?.(); renderLayoutPane?.(); renderPlacePane?.(); renderBulkPane?.(); requestRender();
    logChange(dir < 0 ? 'undo' : 'redo', `project data (${n} layer${n === 1 ? '' : 's'} rebuilt)`);
    toast(`${dir < 0 ? 'Undone' : 'Redone'}: ${from.length} more ${dir < 0 ? 'undo' : 'redo'} step${from.length === 1 ? '' : 's'} left`);
  } catch (e) { console.warn('undo failed', e); toast(`${dir < 0 ? 'Undo' : 'Redo'} failed: ${e.message}`, 'bad'); }
  finally { undoSt.busy = false; }
}
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase(); if (k !== 'z' && k !== 'y') return;
  if (e.target.closest?.('input, textarea, select, [contenteditable=true]')) return;           // text boxes keep their own undo
  if (document.querySelector('dialog[open]')) return;                                           // the layout editor, import windows… have their own
  if (edActive() || tool === 'geomedit' || tool === 'draw' || tool === 'crop') return;
  if (['architecture'].includes(document.querySelector('.tab.active')?.dataset.tab)) return;    // Architecture has its own Ctrl+Z
  e.preventDefault(); undoStep(k === 'y' || e.shiftKey ? 1 : -1);
});
// The Layers button shows when the project was last saved (and a dot while there are unsaved changes), so
// it is visible whether the Layers panel is open or closed. Today: the time; another day: date and time.
let lastSavedAt = null;
function showSavedStamp() {
  const el = document.getElementById('side-saved');
  if (!el) return;
  if (!project) { el.hidden = true; return; }
  let txt = 'not saved yet', full = 'This project has not been saved yet (Ctrl+S)';
  if (lastSavedAt) {
    const d = new Date(lastSavedAt), pad = (n) => String(n).padStart(2, '0'), hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, today = new Date(), same = d.toDateString() === today.toDateString();
    txt = same ? `saved ${hm}` : `saved <span class="sd-date">${day} </span>${hm}`;
    full = `Last saved ${day} ${hm}`;
  }
  if (dirty) { full += ' - there are changes since (they are saved automatically, or press Ctrl+S)'; }
  el.innerHTML = txt; el.title = full; el.classList.toggle('dirty', dirty); el.hidden = false;
}
// Autosave: a few seconds after the last change, the project file is written again (only for a
// project that has been saved once, in a folder the browser already lets us write to: it never
// asks for permission by itself). On by default; Settings → "Save automatically" switches it off.
const autosaveOn = () => { try { return localStorage.getItem('web3dgis.autosave') !== 'off'; } catch { return true; } };
let autosaveTimer = null;
function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  if (!autosaveOn()) return;
  // a project kept in IKAROS (ikaros-mima#150) is sent whole on every save: a minute after the last change, not a few seconds
  const toIkaros = !!folder?.remote;
  autosaveTimer = setTimeout(async () => {
    try {
      if (toIkaros && folder?.remote) {
        if (!dirty || !project || !folder.remote.canWrite || externalChange) return;
        if (await save({ auto: true })) setMsg(`Saved in ${T.database} ${new Date().toLocaleTimeString()}`);
        return;
      }
      if (!dirty || !folder?.canWrite || !folder.projectEntry || !project) return;
      if (folder.root.queryPermission && (await folder.root.queryPermission({ mode: 'readwrite' })) !== 'granted') {
        setMsg('Not saved automatically (folder access needs confirming): press Ctrl+S'); return;
      }
      if (folder.readOnly || externalChange) return;
      if (!(await save({ auto: true }))) return;
      setMsg(`Autosaved ${new Date().toLocaleTimeString()}`);
    } catch (e) { console.warn('autosave failed', e); }
  }, toIkaros ? 60000 : 5000);
}
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

const toLocal = (abs) => new THREE.Vector3(abs[0] - manager.origin[0], abs[1] - manager.origin[1], abs[2] - manager.origin[2]);
const toAbs = (v) => [v.x + manager.origin[0], v.y + manager.origin[1], v.z + manager.origin[2]];
const fmt = (a) => `E ${a[0].toFixed(3)}  N ${a[1].toFixed(3)}  Z ${a[2].toFixed(3)}`;

/** Status line + a pop-up note for finished actions (saved, exported, imported, applied…), so you can see it is done. */
const TOAST_DONE = /^(Saved|Autosaved|Wrote|Exported|Downloaded|Copied|Linked|Imported|Project restored|Folder indexed|Added|Aligned|Georeferenced|Restored|Removed|Applied|Created|Cleared|Reset)/i;
const TOAST_BAD = /^(Error|Not saved|Could not|No permission)/i;
let toastTimer = null;
function toast(text, kind = 'ok') {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = (kind === 'ok' ? '✓ ' : '⚠ ') + text;
  el.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, kind === 'ok' ? 3200 : 7000);
}
installSaveDialog(toast);          // exports ask where to save (Settings → Ask where to save exports)
// A full-window "Opening…" cover with a spinner, the latest status line and a running clock, so a slow folder scan or project load
// can't be mistaken for "nothing happened". It also blocks clicks, so pressing Reopen again and again does nothing. Calls nest.
const tasks = createTasks();         // processing bars with a % (taskbar.js); heavy functions run in a worker (calcworker.js) so the bar moves
const gcalc = (t, fn, ...args) => calc(t, './geotools.js', fn, args);
let busyEl = null, busyDepth = 0, busyTimer = 0, busyT0 = 0;
function busyOn(text, title) {
  if (!busyEl) {
    const st = document.createElement('style');
    st.textContent = '#busy-ov{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.72);backdrop-filter:blur(1.5px);cursor:progress}'
      + '#busy-ov .bz-card{background:#fff;color:#222;border:2px solid #222;border-radius:12px;padding:22px 30px;min-width:300px;max-width:80vw;text-align:center;box-shadow:0 6px 28px rgba(0,0,0,.25);font:15px system-ui,sans-serif}'
      + '#busy-ov .bz-spin{width:44px;height:44px;margin:0 auto 12px;border:5px solid #ddd;border-top-color:#222;border-radius:50%;animation:bzspin .9s linear infinite}'
      + '#busy-ov .bz-t{font-weight:600;font-size:17px;margin-bottom:4px}#busy-ov .bz-m{opacity:.8;min-height:1.3em;word-break:break-word}#busy-ov .bz-c{opacity:.6;font-size:12px;margin-top:6px}'
      + '@keyframes bzspin{to{transform:rotate(360deg)}}';
    document.head.appendChild(st);
    busyEl = document.createElement('div'); busyEl.id = 'busy-ov'; busyEl.hidden = true; busyEl.setAttribute('role', 'status'); busyEl.setAttribute('aria-live', 'polite');
    busyEl.innerHTML = '<div class="bz-card"><div class="bz-spin"></div><div class="bz-t">Opening the project…</div><div class="bz-m"></div><div class="bz-c"></div><div class="bz-c">Please wait</div></div>';
    document.body.appendChild(busyEl);
  }
  if (busyDepth++ === 0) {
    busyT0 = Date.now(); busyEl.hidden = false;
    busyTimer = setInterval(() => { const s = Math.round((Date.now() - busyT0) / 1000); busyEl.querySelector('.bz-c').textContent = `${s} s`; }, 500);
    busyEl.querySelector('.bz-c').textContent = '0 s';
  }
  busyEl.querySelector('.bz-t').textContent = title || (busyDepth > 1 ? busyEl.querySelector('.bz-t').textContent : 'Opening the project…');
  busyEl.querySelector('.bz-m').textContent = text || '';
}
function busyOff() {
  if (busyDepth > 0 && --busyDepth === 0 && busyEl) { clearInterval(busyTimer); busyEl.hidden = true; }
}
function setMsg(text) {
  if (busyEl && !busyEl.hidden && text) busyEl.querySelector('.bz-m').textContent = text;
  $('st-msg').textContent = text || '';
  if (text && TOAST_BAD.test(text)) toast(text, 'bad');
  else if (text && TOAST_DONE.test(text)) toast(text, 'ok');
}

