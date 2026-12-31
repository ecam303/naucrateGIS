#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
# Naucrate GIS (web3dgis), © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
"""
Takes the pictures of the guide (docs/guide/img/*.png) from the made-up site, so they can be made again after the
program changes. Not a test: it checks nothing and is run by hand.

What it needs (see "Making the pictures again" in docs/guide/README.md):
  1. the made-up site:            python docs/guide/tools/make_guide_site.py
     and, in that config.toml, the folder of its object models (for the Objects tab):
         [objects]
         folder = "app/__testdata_guide_extras/Objects"
         layer = "artefacts"
         link_field = "identifier"
         match_sql = "SELECT 'f' || f.id AS uuid, f.identifier FROM naucrate.find f WHERE f.identifier = 'SF-' || %(trench)s || '-' || lpad(%(number)s, 3, '0')"
  2. a database with the starter tables and the site's rows (PostgreSQL with PostGIS):
         python server.py --config <config.toml> --create-starter-tables --srid 32631
         psql -d <database> -f app/__testdata_guide/guide_rows.sql
  3. the plain set-up running on that database (a config.toml made from config.example.toml, no [profile]):
         python server.py --config <config.toml> --no-browser
  4. Playwright with Chrome:       pip install playwright pillow && playwright install chrome

    python docs/guide/tools/make_screenshots.py --url http://127.0.0.1:8790/            # all pictures
    python docs/guide/tools/make_screenshots.py --url http://127.0.0.1:8790/ charts     # only these

Every picture starts from a freshly opened project, so one does not leave pop-ups or panes in the next. The 3D view
is drawn by Chrome's software graphics (no graphics card needed), which is why it looks a little plainer than on a
real computer.
"""
import argparse
import csv
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
IMG = HERE.parent / "img"
EXTRAS = HERE.parents[2] / "app" / "__testdata_guide_extras"   # the thin section, the old plan, the soil spreadsheet
NAME = "Tell Example 2026"                               # the folder name becomes the project name
W, H = 1360, 820

# Copies the made-up site into the browser's own private folder store and makes "Open folder" choose it
# (a script cannot click through the operating system's folder dialog).
MOCK = """
async ([data, name]) => {
  const root = await navigator.storage.getDirectory();
  for await (const [n] of root.entries()) await root.removeEntry(n, { recursive: true });
  const proj = await root.getDirectoryHandle(name, { create: true });
  const files = (await (await fetch(`/${data}/manifest.json`)).json()).filter(f => f !== 'manifest.json');
  for (const f of files) {
    const parts = f.split('/'); let dir = proj;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const w = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
    await w.write(await (await fetch(`/${data}/${f}`)).blob()); await w.close();
  }
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name);
}"""
OPENED = ("() => { const w = window.__web3dgis, s = w.manager.stats(), b = document.getElementById('busy-ov'); "
          "return !!w.project && s.total > 0 && !s.loading && s.loaded === s.total && !(b && getComputedStyle(b).display !== 'none'); }")


def tab(page, t):
    page.evaluate("(t) => document.querySelector(`.tab[data-tab=\"${t}\"]`).click()", t)
    page.wait_for_timeout(700)


def button(page, text):
    page.evaluate("(t) => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === t && b.offsetParent).click()", text)
    page.wait_for_timeout(500)


def cbox(page):
    return page.evaluate("() => { const c = [...document.querySelectorAll('canvas')].filter(c => c.offsetParent)"
                         ".sort((a, b) => b.width * b.height - a.width * a.height)[0].getBoundingClientRect(); return [c.left, c.top, c.width, c.height]; }")


def zoom(page, steps):
    x, y, w, h = cbox(page)
    page.mouse.move(x + w / 2, y + h / 2)
    for _ in range(abs(steps)):
        page.mouse.wheel(0, -240 if steps > 0 else 240)
        page.wait_for_timeout(150)


def save(page, name, wait=1200):
    page.wait_for_timeout(wait)
    tmp = IMG / f"{name}.full.png"
    page.screenshot(path=str(tmp))
    Image.open(tmp).convert("RGB").quantize(colors=192, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(IMG / f"{name}.png", optimize=False)
    tmp.unlink()
    print("picture", name, flush=True)


# ---- the pictures: each gets a page with the made-up site open, the camera on the whole site --------------------------
def overview(page):
    tab(page, "project")
    save(page, "overview")


def popup(page):
    tab(page, "analysis"); button(page, "Identify")
    x, y, w, h = cbox(page)
    page.mouse.click(x + w * 0.36, y + h * 0.47)
    save(page, "popup", 2000)


def symbology(page):
    tab(page, "symbology")
    v = page.evaluate("() => [...document.querySelector('#sym-layer').options].find(o => o.textContent.includes('Finds')).value")
    page.select_option("#sym-layer", v)
    save(page, "symbology")


def section(page):
    tab(page, "analysis"); button(page, "Section")
    x, y, w, h = cbox(page)
    page.mouse.click(x + w * 0.22, y + h * 0.52); page.wait_for_timeout(600)
    page.mouse.click(x + w * 0.50, y + h * 0.38); page.wait_for_timeout(3000)
    button(page, "View section face-on")
    save(page, "section", 3000)


def bulk(page):
    tab(page, "analysis"); page.click("#btn-bulk"); page.wait_for_timeout(1000)
    page.select_option("#bk-material", "bag:pottery"); page.wait_for_timeout(400)
    page.select_option("#bk-display", "choropleth")
    page.evaluate("() => document.getElementById('bk-run').click()")
    save(page, "bulk_finds", 3500)


def density(page):
    tab(page, "analysis"); page.click("#btn-heat"); page.wait_for_timeout(800); page.click("#hm-go")
    save(page, "find_density", 5000)


def timeline(page):
    tab(page, "analysis"); page.click("#btn-time"); page.wait_for_timeout(1200)
    page.click("#tb-play"); page.wait_for_timeout(9000); page.click("#tb-play")
    save(page, "timeline")


def matrix(page):
    tab(page, "project")
    for sel in ("#layer-tree .tgroup.lvl0 > .tg-head .tg-tw", "#layer-tree .tgroup.lvl1 > .tg-head .tg-tw", "#layer-tree .trench[data-trench=A] .grp-head .name"):
        page.click(sel); page.wait_for_timeout(700)           # unfold the Models list down to trench A
    page.click("#layer-tree .viewtoggle button[data-v=matrix]")
    page.wait_for_timeout(1500)
    page.evaluate("() => { const n = document.querySelector('#layer-tree .mx-node'); if (n) n.scrollIntoView({ block: 'center' }); }")
    save(page, "harris_matrix", 2500)


def charts(page):
    tab(page, "charts")
    save(page, "charts", 3000)


def landscape(page):
    tab(page, "landscape"); page.click("#btn-ls-open"); page.wait_for_timeout(1500)
    page.select_option("#ls-level", "context"); page.wait_for_timeout(500); page.click("#ls-draw")
    save(page, "landscape", 3000)


def layout(page):
    tab(page, "symbology")                               # colour the finds first, so the legend has something to say
    v = page.evaluate("() => [...document.querySelector('#sym-layer').options].find(o => o.textContent.includes('Finds')).value")
    page.select_option("#sym-layer", v); page.wait_for_timeout(600)
    tab(page, "layout"); page.click("#btn-layout-new")
    save(page, "layout", 4000)


def annotations(page):
    tab(page, "annot"); page.click("#annot-add")
    x, y, w, h = cbox(page)
    page.mouse.click(x + w * 0.36, y + h * 0.47); page.wait_for_timeout(800)
    page.fill("#annot-title", "Burnt patch"); page.fill("#annot-note", "Dark soil against the wall. Check the photos.")
    page.fill("#annot-author", "A. Digger"); page.click("#annot-ok")
    save(page, "annotations", 1800)


def query(page):
    tab(page, "query")
    save(page, "query")


def health(page):
    tab(page, "project"); page.click("#btn-health")
    save(page, "project_health", 2500)


def helppanel(page):
    tab(page, "analysis")
    page.evaluate("() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '?' && b.offsetParent).click()")
    save(page, "help_panel", 1500)


# ---- the tabs that need the extras (docs/guide/tools/guide_extras.py) -----------------------------------------------------
def hide_side(page):
    page.click("#side-toggle-top"); page.wait_for_timeout(500)   # the Models and Layers panel away: these tabs have their own lists


def objects(page):
    tab(page, "objects"); page.wait_for_timeout(2500); hide_side(page)
    page.evaluate("() => [...document.querySelectorAll('*')].find(e => e.children.length <= 4 && e.offsetParent && /^Cup/.test(e.textContent.trim()) && e.textContent.length < 80).click()")
    save(page, "objects", 5000)


def architecture(page):
    """Two segments of the end-of-season model, each given a phase. The triangles are chosen by number through the
    view's own apply(), which is what the Lasso and the Brush call: a script cannot paint with a steady hand. The mesh
    is written floor first (3200 triangles), then the west wall (392), then the south wall."""
    tab(page, "architecture"); page.wait_for_timeout(2500); hide_side(page)
    J = "async ([a0, a1, seg]) => { const v = (await import('/js/architecture.js')).__arch.view; const [k, s] = [...v.seg.entries()][0]; v.erase = false; v.active = seg; const t = []; for (let i = a0; i < Math.min(a1, s.n); i++) t.push(i); v.apply([[k, t]]); }"
    for seg, (a0, a1), phase, event in ((0, (3200, 3592), "Phase 1", "first wall"), (1, (3592, 99999), "Phase 2", "wall added")):
        page.fill("#rg-phase", phase); page.fill("#rg-event", event); page.click("#rg-new"); page.wait_for_timeout(500)
        page.evaluate(J, [a0, a1, seg]); page.wait_for_timeout(500)
    page.evaluate("() => [...document.querySelectorAll('#ar-list a')].find(a => a.textContent.trim() === 'all').click()")   # Show segmented phases: all
    page.wait_for_timeout(600); page.click("#av-reset")
    save(page, "architecture", 2500)


def sections(page):
    tab(page, "micro"); page.wait_for_timeout(1500); hide_side(page)
    page.click("#mi-add"); page.wait_for_timeout(1000)
    page.set_input_files("#mi-file", str(EXTRAS / "thin_section_S-A-13.jpg")); page.wait_for_timeout(3500)
    page.fill("#mi-name", "S-A-13"); page.select_option("#mi-trench", "A")
    page.fill("#mi-notes", "Ashy band across the middle. Invented example.")
    save(page, "sections", 2000)


def correlations(page):
    """The soil spreadsheet is put into the project's tables directly, as Project → Tables… would after reading the CSV
    (that dialog opens the operating system's file chooser, which a script cannot use)."""
    rows = list(csv.reader(open(EXTRAS / "soil_chemistry.csv", encoding="utf-8")))
    page.evaluate("""([head, rows]) => { window.__web3dgis.project.tables = [{ id: 'soil', name: 'Soil chemistry', source: 'soil_chemistry.csv', key: ['Sample'],
        columns: head.map((n, i) => ({ name: n, type: i === 0 || i === 2 ? 'text' : 'number' })), rows }]; }""", [rows[0], rows[1:]])
    tab(page, "corr"); page.wait_for_selector("#co-tb", timeout=15000); hide_side(page)
    page.select_option("#co-tb", "soil")
    page.wait_for_function("() => /samples placed/.test(document.getElementById('co-note').textContent)", timeout=30000)
    save(page, "correlations", 4000)


def planstudio(page):
    tab(page, "old"); page.wait_for_selector("#ods-ov", state="visible")
    page.click("input[name=ods-type][value=plan]"); page.wait_for_selector("#pls-ov", state="visible")
    page.set_input_files("#pls-file", str(EXTRAS / "old_plan_1968.png"))
    page.wait_for_function("() => window.__web3dgis.plansState_().plan", timeout=10000); page.wait_for_timeout(800)

    def at(x, y):                                        # plan pixels (y up) -> page coordinates, with the plan fitted
        r = page.evaluate("() => { const r = document.getElementById('pls-cv').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }")
        k = min(r[2] / 1000, r[3] / 800) * 0.94
        return r[0] + r[2] / 2 + (x - 500) * k, r[1] + r[3] / 2 - (y - 400) * k

    page.click("#pls-modes [data-m=cp]")                 # three of the plan's grid pegs as control points
    for (x, y) in ((150, 150), (650, 150), (650, 650)):
        page.mouse.click(*at(x, y)); page.wait_for_selector(".eb"); page.click(".eb .eb-ok"); page.wait_for_timeout(150)
    for i, (e, n) in enumerate(((431200, 4581300), (431205, 4581300), (431205, 4581305))):   # where those pegs are on the made-up site
        for f, val in (("E", e), ("N", n)):
            box = page.locator(f'input[data-k=cp][data-f={f}][data-i="{i}"]'); box.fill(str(val)); box.press("Tab"); page.wait_for_timeout(100)
    save(page, "plan_studio", 1200)


PICTURES = [overview, popup, symbology, section, bulk, density, timeline, matrix, charts, landscape, layout, annotations, query, health, helppanel,
            objects, architecture, sections, correlations, planstudio]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://127.0.0.1:8790/")
    ap.add_argument("--data", default="__testdata_guide", help="the made-up site's folder under app/")
    ap.add_argument("only", nargs="*")
    a = ap.parse_args()
    IMG.mkdir(exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        if not a.only or "start" in a.only:               # the start screen, before any project is open
            page = b.new_page(viewport={"width": W, "height": H})
            page.goto(a.url); page.wait_for_function("() => document.getElementById('db-status').classList.contains('ok')", timeout=20000)
            save(page, "start_screen", 1500); page.close()
        for fn in PICTURES:
            if a.only and fn.__name__ not in a.only:
                continue
            page = b.new_page(viewport={"width": W, "height": H})
            errs = []
            page.on("pageerror", lambda e: errs.append(str(e)))
            try:
                page.goto(a.url); page.wait_for_function("() => document.getElementById('db-status').classList.contains('ok')", timeout=20000)
                page.evaluate(MOCK, [a.data, NAME]); page.click("#btn-open")
                page.wait_for_function(OPENED, timeout=120000); page.wait_for_timeout(4500)     # also lets the "Folder indexed" note go
                page.click("#vt-all"); page.wait_for_timeout(900); zoom(page, 1)
                fn(page)
            except Exception as e:                       # one picture failing does not stop the others
                print("FAILED", fn.__name__, str(e)[:300], flush=True)
            if errs:
                print("page errors in", fn.__name__, errs[:2], flush=True)
            page.close()
        b.close()


if __name__ == "__main__":
    sys.exit(main())
