# Importing your spreadsheets (CSV or Excel) into the starter tables

If your records live in spreadsheets, you can put them into the starter tables (schema `naucrate`) with one command per
sheet. The viewer itself never writes to a database; this command is the one (besides `--create-starter-tables`) that does,
and it always **shows you what it would do first**.

```
   1. contexts  ──►  2. sub-units  ──►  3. finds · bags · samples · photos
        │
        └─────────►  stratigraphy (which context lies over which)

   Go in this order: a find can only be tied to a context that is already in the database.
   Trenches are made for you the first time a sheet mentions them.
```

## The two steps for every sheet

```powershell
# 1. Preview: nothing is written
py server.py --import-table contexts.xlsx --into context

# 2. Looks right? The same command with --apply writes it (all of it, or none if any row has a problem)
py server.py --import-table contexts.xlsx --into context --apply
```

Running a sheet twice never makes doubles: a row is skipped when the same context, find number, sample number, bag or photo
is already there. So you can add new rows to the sheet and import it again.

## What each table expects

The first row names the columns. Names are matched loosely (capitals, spaces, dots and underscores do not matter), so
`Context No.`, `context_number` and `CONTEXT` all work. Columns it does not understand are listed and ignored.

| `--into` | Needs | Optional columns |
|---|---|---|
| `trench` | code | name, project, area, description |
| `context` | trench, context number | type, title, description, interpretation, phase, status, opened, closed |
| `unit` | trench, context, sub-unit number | title, description, opened, closed |
| `find` | find number | trench + context (or sub-unit), category, material, object type, description, date found, length / width / height (mm), weight (g), **easting, northing, height** |
| `bag` | trench, context (or sub-unit), material | bag number, count, weight (g), date collected, notes |
| `sample` | sample number | trench + context, type, description, date taken, easting, northing, height |
| `photo` | trench, context, url | thumbnail url, caption, date |
| `stratigraphy` | trench, above, below | relation (above, cuts, fills, abuts...) |

* Dates can be `2026-07-14` or `14/07/2026` (Excel date cells work too).
* Positions are put in the grid the database was made with (the `--srid` of `--create-starter-tables`).
* All rows of a sheet from one trench and no trench column? Add `--trench A`.
* A sheet with several tabs: `--sheet "Finds"` (the first tab is read by default).
* A column with an unusual name: `--map "Locus code=number"` (repeat `--map` for more).

## If something is wrong

The preview lists every row with a problem and its row number in the sheet ("row 14: context A/99 is not in the database").
Nothing is written while any problem is left, so fix the sheet (or delete those rows) and run again.

Excel files need one extra package, installed once: `py -m pip install openpyxl` (or save the sheet as CSV from Excel:
File, Save As, CSV; semicolons and commas both work).
