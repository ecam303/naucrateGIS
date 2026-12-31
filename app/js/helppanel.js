// SPDX-License-Identifier: GPL-3.0-or-later
// Naucrate GIS, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// The help panel: the "?" at the right of the tabs. Short answers to "how do I…", searched by any word, with the topics of
// the tab being looked at first. The texts are here (TOPICS), written for this program; nothing is fetched from the internet.
// Each topic: [tab, title, where to find it, what to do]. Pure parts (search, order) are tested in tests/helppanel.mjs.
import { say } from './profile.js';                    // fills {context}, {finds}… with the words in use
export const TOPICS = [
  ['project', 'Use my own words (layer, spit, artefact…)', 'Project → Settings → Your words', 'Type what this project calls a context, the part of one dug in one go, and a find, then press Use these words. Tabs, buttons, pop-ups and help use them at once. They are kept in the project file. The New project box has the same boxes; empty boxes go back to the usual words.'],
  ['project', 'Open a project', 'Project → Open project', 'Choose the folder that holds your 3D models. The program reads the folder as it is and never changes the model files. Reopen last opens the folder used before.'],
  ['project', 'Save, and what is saved', 'Project → Save', 'Save writes one small project file into the folder: layers, symbology, layouts, analyses, notes and the view. The models and the database are not copied or changed.'],
  ['project', 'Connect a database', 'Database (panel on the left) → Database connection…', 'Type the server, port, database name and your login. The program only reads: nothing here can change the database. Without a database the models still open.'],
  ['project', 'New tables in the database', 'Project → Tables → In the database', 'Lists every table and view your login can see. Open one to look at it, add a table with shapes as a layer, or copy any table into the project\'s tables.'],
  ['project', 'Spreadsheets as tables', 'Project → Tables…', 'Add CSV, Excel or DBF files. Tick the key column(s), then join a table to a layer or link it to {contexts}, {finds} or samples (Linked data).'],
  ['project', 'Photos kept in folders, with a register', 'Project → Tables… → Linked data', 'Add the spreadsheet that lists your photos and link it as Photos. Say which column holds the file (its name or whole path) and which the context or find. The photos then show in the pop-ups. Pictures are looked for by name in the project folder and in photo folders you choose.'],
  ['project', 'Send the project to someone', 'Project → Archive package…', 'One zip with the project file, every layer and table in open formats, a list of the models, a data dictionary and a README. The model files are listed, not copied.'],
  ['project', 'Work without the server', 'Database (panel on the left) → Offline copy', 'Make a copy while connected; when the server cannot be reached the program answers from the copy and says so.'],
  ['project', 'It is slow', 'Project → Settings → Why is it slow?', 'Shows whether the graphics card is used and how much is in memory. Light mode for this computer lowers the detail on a weak laptop without changing the project.'],
  ['project', 'Choose which tabs are shown', 'Project → Settings → Tab organisation', 'Tick the tabs to show and put them in order. Simple mode shows a short set. The eye at the right of the tabs hides the tools to give the view more room.'],
  ['project', 'Update the program', 'Project → Settings → Updates', 'Check for updates, install, then Relaunch so the new version is the one running. Your settings, login and projects are left alone.'],
  ['landscape', 'Where a kind of {find} occurs', 'Landscape → {Finds} across places', 'Choose the {finds} and the column that splits them into kinds, then what counts as a place ({context}, trench or area). Distribution lists the places that have a kind; Draw on the map makes a points layer of them.'],
  ['landscape', 'Compare places, or see what lies near one', 'Landscape → {Finds} across places', 'Compare places: tick two or more to see the kinds they share and the kinds only one has. Neighbours of a place: choose a place and a distance to list the places around it and what they share.'],
  ['landscape', 'Known sites with their references', 'Landscape → Known sites', 'Add your list of sites as a points layer, choose it here and press Mark the sites: green where this project has data, orange elsewhere. Click a site on the map for its reference and a button that opens it.'],
  ['landscape', 'Terrain of the country around the site', 'Landscape → Regional terrain', 'Adds the Copernicus 30 m terrain around the middle of the view as a DEM. Points with no height lie on it and Viewshed can use it between sites. It is coarse: metres off within a site.'],
  ['analysis', 'Measure a distance or a height', 'Analysis → Measure', 'Click two points on a model. The pane shows the distance, the plan distance and the height difference.'],
  ['analysis', 'Cut a section', 'Analysis → Section', 'Click two points for the line of the cut. Save the section to come back to it, or Export JPG with a scale bar.'],
  ['analysis', 'What can be seen from here', 'Analysis → Viewshed', 'Click the viewpoint, set the eye height, then Calculate. Green is seen, red is not. Line of sight tests one target and draws the line.'],
  ['analysis', 'Volumes of {contexts}', 'Analysis → Calculate volume', 'The volume between the surface that opened {aContext} and the one that closed it, inside its outline, with {find} densities.'],
  ['analysis', '{Bulks} on the map', 'Analysis → {Bulks}', 'Counts or weights of pottery, obsidian and other {finds} per unit, {context}, trench or area, as shaded polygons or charts on the map.'],
  ['analysis', 'Buffer, clip, merge, join', 'Analysis → Vector and raster tools', 'Each tool makes a new layer and leaves its sources alone. Spatial join gives each shape the columns of the polygon it lies in; Merge puts two layers into one.'],
  ['analysis', 'Cut a raster to the part you want', 'Analysis → Vector and raster tools → Crop a raster (draw the outline on the map)', 'Choose the raster, press Run, click round the part to keep and double-click. The original is switched off, not changed.'],
  ['analysis', 'Contours and relief', 'Analysis → Contours from DEM, and Vector and raster tools', 'Contour lines from a DEM as a layer; hillshade, slope, sky-view factor and other relief pictures to find small features.'],
  ['analysis', 'Draw your own shapes', 'Analysis → Draw new shapes', 'Points, lines or polygons drawn on the models into a layer of your own, with the fields you choose.'],
  ['analysis', 'Play the excavation through time', 'Analysis → Timeline', 'A slider over the opening and closing dates of the {contexts}: each surface appears when its {context} was opened.'],
  ['project', 'Put layers and rasters in groups', 'Layers panel → ＋ group, or right-click → Move to group', 'Each list (database layers, queries, shapes, rasters) has its own groups and sub-groups. Drag a row onto a group, or onto another row to place it before that row.'],
  ['project', 'Reorder or hide the groups of models', 'Models list: drag a group name; right-click → Hide group from project', 'A hidden group leaves the list and its models are not loaded. The link at the top of Models brings it back.'],
  ['project', 'See what a raster is', 'Right-click a raster → Properties', 'A small window with its size, cell size, extent, heights and histogram, and its settings: opacity, lay on a DEM, shift.'],
  ['project', 'Models stop loading: memory limit', 'Project → Settings → Models in memory', 'Automatic by default. On a computer with plenty of memory untick automatic and type a higher number, or 0 for no limit.'],
  ['symbology', 'Colour a layer by a column', 'Symbology → choose the layer', 'Single colour, categories (one colour per value) or graduated (classes of a number). Labels are set here too.'],
  ['query', 'Find records and show their models', 'Query', 'Build a question (for example phase = 2), then Filter models or Highlight models. Tables of the project can be asked too.'],
  ['layout', 'Make a map for print', 'Layout → Layout', 'A page with the map, legend, scale bar and north arrow. Add text, pictures and inset maps; export as PDF or PNG.'],
  ['layout', 'Zoom or move the map on the page', 'Layout → select the map → Adjust the map in its frame', 'The buttons zoom, move and turn the map inside its frame; Move the map with the mouse lets you drag and scroll. The 3D view is not moved.'],
  ['layout', 'Put a render or a section picture on the page', 'Layout → Picture from the project…', 'Lists the saved renders and the Sections pictures of the project. Click one to place it.'],
  ['objects', 'Models of {finds}', 'Objects', 'A gallery of object models, each tied to its {find} record. A linked table can give each object more fields.'],
  ['architecture', 'Phases of the walls', 'Architecture → Phasing', 'Paint or lasso parts of the End of Season model and give them a phase; the Harris matrix shows their order.'],
  ['architecture', 'Build a reconstruction', 'Architecture → Create reconstruction', 'Walls from corners or along a line, roofs, stairs and parts from the library. Purple handles slide a wall; Undo and Redo step through the changes.'],
  ['architecture', 'Save a picture of a reconstruction', 'Architecture → Create reconstruction → Render → Save render', 'Saved renders are listed in the Renders tab and can be put on a layout page.'],
  ['micro', 'Thin sections and baulk sections', 'Sections', 'Import the picture of a section, place it on the site and draw the {contexts} on it.'],
  ['annot', 'Leave a note on the site', 'Annotations → Add note', 'Click the spot, then write the note. Notes have an author, a date and open / done, and can be searched and exported.'],
  ['edit', 'Align or georeference a model', 'Edit → Align', 'Pick matching points on the model and on the site. The original file is never changed: the move is kept in the project.'],
  ['charts', 'Charts of {finds}', 'Charts', 'Bar, line and pie charts of the {bulks} and of linked tables, by trench, {context} or category.'],
  ['corr', 'Do two things go together', 'Correlations', 'Scatter plots and correlation of two measures per {context}, with the method written out under the chart.'],
  ['any', 'Undo a change', 'Ctrl+Z, Ctrl+Y', 'Steps back and forward through changes to layers, shapes, layouts and reconstructions. Moves of models, the camera and Settings are not undone this way.'],
  ['any', 'Hide and show the side panels', 'The ◂ ▸ buttons at the edges of each panel', 'Every tab can hide its list and its details to give the middle more room.'],
];
const norm = (s) => String(s || '').toLowerCase();
/** Topics matching every word of the search, in the words in use now (the texts above carry {context}, {finds}…), the topics of `tab` first, then general ones, then the rest in the order above. */
export function findTopics(text = '', tab = '') {
  const words = norm(text).split(/\s+/).filter(Boolean);
  const hit = TOPICS.map(t => t.map(say)).filter(t => words.every(w => norm(t.slice(1).join(' ')).includes(w)));
  const rank = (t) => (t[0] === tab ? 0 : t[0] === 'any' ? 1 : 2);
  return hit.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map(x => x.t);
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function init() {
  const nav = document.querySelector('#ribbon nav.tabs'); if (!nav || document.getElementById('help-btn')) return;
  const dlg = document.createElement('dialog'); dlg.id = 'help-dlg'; dlg.className = 'help-dlg';
  dlg.innerHTML = `<div class="help-head"><b>Help</b><input type="search" id="help-q" placeholder="Search: a word or two, for example print, wall, table…"><button type="button" id="help-close" class="small-btn" title="Close (Esc)">×</button></div>
    <div id="help-count" class="small muted"></div><div id="help-list" class="help-list"></div>`;
  document.body.appendChild(dlg);
  const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'help-btn'; btn.className = 'help-btn'; btn.textContent = '?'; btn.title = 'Help: how do I…';
  const tabName = (id) => nav.querySelector(`button.tab[data-tab="${id}"]`)?.textContent.trim().replace(/\s*\(.*$/, '') || '';
  const cur = () => nav.querySelector('button.tab.active')?.dataset.tab || 'project';
  const draw = () => {
    const tab = cur(), list = findTopics(dlg.querySelector('#help-q').value, tab);
    dlg.querySelector('#help-count').textContent = list.length ? `${list.length} topic${list.length === 1 ? '' : 's'}${dlg.querySelector('#help-q').value ? '' : `, those of the ${tabName(tab)} tab first`}` : 'Nothing found: try one shorter word.';
    dlg.querySelector('#help-list').innerHTML = list.map(t => `<details class="help-item"${list.length <= 3 ? ' open' : ''}><summary><b>${esc(t[1])}</b>${t[0] !== 'any' && tabName(t[0]) ? ` <span class="help-tab${t[0] === tab ? ' here' : ''}">${esc(tabName(t[0]))}</span>` : ''}</summary>
      <div class="help-where">${esc(t[2])}</div><div>${esc(t[3])}</div></details>`).join('');
  };
  dlg.querySelector('#help-q').oninput = draw;
  dlg.querySelector('#help-close').onclick = () => dlg.close();
  btn.onclick = () => { if (dlg.open) return dlg.close(); draw(); dlg.show(); dlg.querySelector('#help-q').focus(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dlg.open) dlg.close(); });
  // just before the eye, at the right end of the row of tabs (tabprefs.js makes that row; wait for it)
  const place = () => { const row = nav.parentElement, eye = document.getElementById('tools-eye'); if (!row.classList.contains('tabrow') || !eye) return false; row.insertBefore(btn, eye); return true; };   // the eye stays last
  if (!place()) { const t = setInterval(() => { if (place()) clearInterval(t); }, 100); setTimeout(() => clearInterval(t), 5000); }
}
if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init(); }
