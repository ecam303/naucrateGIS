# Automated tests

Browser tests use Playwright + Chrome (`pip install playwright && playwright install chrome`)
against `server.py` and a PostGIS test database.

* `e2e_test.py` (20 checks): loading, precision, georeferencing sidecars, identify, queries,
  measure, section, save and reopen. Demo data from `sample_data/` (public schema).
* `context_folders_test.py` (10 checks): archive layout `TrenchP/34b35a/`, model → context key.
* `keros_v03_test.py` (17 checks): a database with the real Keros CIF column structure:
  context/find/ASU pop-ups with photos and finds, Open context panel, single-point finds,
  ASU polygons draped onto their context's model.
* `scale_test.py`: 1,500+ models: indexing, parallel loading, picking, memory budget.
* `zoom_test.py` (11 checks): framing with a far-away model and a stray vertex, zoom buttons,
  F key, double-click, no auto-zoom after the user moves, Firefox-style folder chooser.
