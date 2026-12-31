// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// Project file format (project.3dgis.json in the project folder root).
//
// Principles
//  * The project stores SETTINGS, not data: which models are shown, how they are
//    styled, saved queries, views, measurements, sections. Models stay as files;
//    database content stays in PostGIS and is re-queried live when reopening.
//  * Paths are RELATIVE to the project folder, so the folder can be moved or copied
//    to another computer and still open.
//  * Coordinates (camera, bookmarks, measurements, sections) are stored ABSOLUTE in
//    the project CRS (float64 in JSON), not in the viewer's shifted local frame, so
//    they remain valid even if the site origin changes.
//  * No credentials: the database connection lives in the local server's config.

import { DEFAULT_NAMING, OLD_PATTERNS } from './modelnames.js';

export const FORMAT = 'web3dgis-project';
export const VERSION = 1;               // v0.2-v0.5 only add optional fields

export function newProject(name) {
  return {
    format: FORMAT, version: VERSION, name,
    savedAt: null,
    crs: 32635,                        // WGS 84 / UTM 35N; heights EGM2008 (not transformed)
    origin: null,                      // [E, N, Z] site origin, set by the first model loaded
    settings: { maxTex: 2048, budgetMB: 1500, shade: false },
    naming: { ...DEFAULT_NAMING },     // folder layout + model name -> database key rule
    words: {},                         // your own words for a context, a sub-unit and a find (words.js): only those that differ from the installation's, e.g. { context: 'locus', contexts: 'loci' }
    photos: { dirs: [] },              // photo register (photoreg.js): the linked photo folders [{ key, name }]; the register itself is a table linked as kind 'photo'
    links: [],                         // linked data (datalinks.js): [{ id, tableId, kind, map: {role: column}, parent }]: which table holds which kind of record
    rasterGroups: { empty: [], collapsed: {} },   // groups of the rasters in the Layers panel (a raster's own group is r.group, "Group › Sub-group")
    treeOrder: {},                     // your own order of the groups in the Models list: { '<grouping>|<parent group>': [names] }
    hiddenGroups: [],                  // groups hidden from the project (right-click a group): [{ key, name, trenches, paths }]
    dbAdded: [],                       // layers added from the list of database tables (dbtables.js): [{ name, schema, table, geom, label }]; registered with the server again when the project opens
    tables: [],                        // Table library: spreadsheets / old-database exports kept as tables ({id,name,source,columns,rows,key})
    joinLayer: null,                   // DB layer describing each model (e.g. contexts)
    joinField: null,                   // its column whose values equal the OBJ file name stems
    groups: {},                        // dir -> { visible, opacity, offset }
    hiddenModels: [],                  // model paths switched off individually
    queries: [],                       // { id, name, layer, conditions, mode, color, visible, size, linkField }
    bookmarks: [],                     // { name, position:[E,N,Z], target:[E,N,Z] }
    measurements: [],                  // { a:[E,N,Z], b:[E,N,Z] }
    section: null,                     // { a, b, flip, thickness }
    camera: null,                      // { position, target }
    // v0.4
    crops: {},                         // model path -> [cut, ...] (see crop.js); OBJ files untouched
    bulk: [],                          // bulk-finds layers (see Bulk finds tab)
    // v0.5 Harris matrix (Contents → Matrix)
    trenchView: {},                    // trench code -> 'list' | 'matrix'
    spaces: {},                        // trench code -> [{ id, name, contexts: [uuid, ...] }]
    matrixFlip: {},                    // trench code -> true / false (absent = automatic check)
    matrixStructures: {},              // trench code -> 'own' (default) | 'inline' | 'hidden'
    trenchShow: {},                    // trench code -> shown? (absent: on when it has models)
    matrixAll: {},                     // trench code -> false = only contexts that have a model
    asuLink: null,                     // { layer, field, template }: ASU of "..asu2a" models
    // v0.6.1
    labels: { on: true, off: {}, models: false, layers: {}, moved: {} },   // layers: query id -> column; moved: label id -> [E, N, Z]
    modelKeys: {},                     // model path -> context key linked by hand (e.g. "V/27")
    // v0.7
    transforms: {},                    // model path -> { m: 4x4 absolute->absolute, ref, pairs, rms, scale, mode, at } (align.js)
    savedSections: [],                 // { name, section, camera }: section views to reopen
    // v0.7.1
    matrixEdits: {},                   // trench -> [{ a, b, rel: 'above' | 'same' | 'none' }]: relationships set by hand
    projectYears: {},                  // database project name -> year set by hand, for ordering projects newest first in the Models list
    modelFixes: {},                    // model path -> placement chosen for that one model (Reproject mesh): { assumeCrs, prjText, prjName, swapXY, upAxis, offset }
    dupKept: [],                       // groups of models of one context the person marked "keep both" (Duplicate models)
    removedModels: [],                 // model paths left out of this project (files not deleted)
    fullRes: [],                       // model paths loaded at full texture size and triangle count (right-click -> Load full resolution)
    knownPoints: [],                   // { name, E, N, Z }: surveyed targets for Edit → Align → known points
    // v0.8
    geomEdits: [],                     // the fix list: corrected geometries (Edit → Edit geometry), exported as SQL / CSV
    linkedModels: [],                  // { key, subdir }: model folders linked in place (not copied); handle kept in IndexedDB under key
    bulkQueue: [],                     // model paths brought in with Bulk import, waiting to be aligned / divided
    divideParts: {},                   // original model path -> [paths of the parts saved from it] (Edit → Crop / divide)
    solidLayers: [],                   // saved volume solids: { id, name, items, style…, file } (geometry in solids/<id>.bin.gz)
    // v0.9.19
    localGrids: [],                    // local grids: saved links between a site's own measuring system and real-world coordinates (localgrid.js); local numbers are never overwritten
    savedBreaks: [],                   // { name, breaks: [edges], ramp }: class breaks kept by the person (Symbology → Saved breaks)
    localLayers: {},                   // shapefile layers: query id -> { features } (GeoJSON-like, with Z); see Project → Shapes
    rasters: [],                       // { id, name, rel | handle key, kind, visible, opacity, z, onDem, offsetZ, detail }
    // v0.9
    modelTrench: {},                   // model path -> trench code set by hand (Reassign; '' = no trench)
    eosModels: {}, chartAreas: '', corr: {}, shapeGroups: { collapsed: {} },                     // model path -> season year (or true / false) set by hand: an end-of-season model (Reassign)
    modelOpacity: {},                  // model path -> 0..1 (per-model opacity slider)
    // v0.9.8
    divideDone: {},                    // original model path -> [context numbers already saved as parts]
    // v0.9.10
    database: 'server',                // 'server' = uses the project database | 'none' = a 3D GIS of own files only
    changelog: [],                     // { at (ISO time), by, action, detail }: everything done to the project (Change log)
    divExclude: [],                    // category values left out of diversity indexes (e.g. "Too Small")
    // v0.9.12
    architecture: { items: {}, attrib: true, fade: 1, regions: [], phaseColors: {}, polyLayers: [] },   // reconstructions: model path -> { title, island, phase, trench, building, author, date, sources, notes }; regions = segments painted on the EoS model; polyLayers = polygon layers ticked
    micro: { slabs: [] },              // micromorphology samples (see micro.js): name, context, picture (micro/<id>.jpg), place on the face
  };
}

export function validate(obj) {
  if (!obj || obj.format !== FORMAT) throw new Error('Not a web3dgis project file');
  if (obj.version > VERSION) {
    throw new Error(`Project was saved by a newer version (format ${obj.version})`);
  }
  // Fill any fields added in later versions with defaults (forward-compatible loading).
  return { ...newProject(obj.name || 'project'), ...obj,
           settings: { ...newProject('').settings, ...(obj.settings || {}) },
           naming: { ...DEFAULT_NAMING, ...(obj.naming || {}),
                     ...(OLD_PATTERNS.includes(obj.naming?.pattern) ? { pattern: DEFAULT_NAMING.pattern } : {}) } };
}
