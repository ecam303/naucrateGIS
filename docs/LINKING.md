# Link your data

Most projects have a dozen spreadsheets, not one database. Naucrate lets you **link any number of tables**
(CSV, Excel, DBF, FileMaker XML) to the kinds of record it works with, and to each other. You do not need
a database to do this, and your files are never changed.

## What you do

1. **Add the files.** *Project → Data → Tables…* → *Add files…* (or *Add a folder…*): a dozen files at once is fine.
   Each file (each Excel sheet) is a table of the project.
2. **Link a table.** Open the Micromorphology tab and press *Link a table…*, or use *Linked data* at the top of the Tables
   pane. Choose what the table holds:
   * **Samples** (micromorphology, thin sections): name, trench, context, E, N, Z
   * **Objects** (special finds with 3D models)
   * **Finds counted by context** (pottery, bone, stone…): the context, the kind of find, a count, a weight
   * **Another table that belongs to a table** (results, notes)
3. **Check the columns.** The program guesses the columns from their headings ("Context No.", "Easting"…). You
   confirm or change them. Nothing is kept until you press *Keep this link*.
4. **Read the check.** Before anything is kept it says how many rows found a context (for example *"148 rows;
   141 matched a context; 7 did not"*) and lists the rows that did not, with the nearest misses ("same number in
   trench C", "same digits"). A context written as one text ("P 61", "P/61", "P_61") is split into trench and number.
   A number that exists in several trenches is **not guessed**: name the trench.
5. **Say if a table belongs to another** (optional): results that share a sample number with the samples, for
   example. Tick the parent's key column(s) in the Tables pane first.

## What happens next

* **Several tables of one kind are merged** into one list (two seasons' sample lists, say). Each record says which
  table it came from. A row is never dropped: one that finds no context is listed without one.
* **Every tab that needs this kind of record uses it.**
  * *Samples*: the Sections tab (Micromorphology).
  * *Objects*: the Objects tab. The row whose find number is the model's is shown beside the model, also when the database
    has no such find. Numbers are compared without spaces, punctuation, case, a leading "SF" or leading zeros
    (`SF P-12` = `SFP12` = `sfp012`). *Link a table…* is at the top of the list of objects.
  * *Finds counted by context*: a source in **Bulk finds** (its number columns summed on the context polygons, split by its
    kind-of-find column), in the **Charts** tab, the **Lasso** and **Correlations**, listed with the database's own sources
    and marked "(linked table)". A row that finds no context is not dropped: it is counted as *not placed*.
  * Reconstructions (Architecture tab) take nothing from linked tables yet.
* **Try it with the examples** in `sample_data/link_examples/` (three small invented tables).
* **It travels.** The links are saved in the project file, so a colleague who opens the project (or installs
  your set-up kit with the project) has the same links. Only the model folders need relinking.
* **A relational database is built as you go.** *Build a local database* (in the Tables pane) writes one GeoPackage /
  SQLite file with a UUID for every record. A table you said belongs to another becomes a matching `…_uuid` column
  and a row in the file's `_links` table. The file's `_data_links` table says which column of which table plays which
  role (sample name, context…), so whoever opens it years later can tell what it is.

## Photos kept as files: the photo register

Many projects have no image server. They have a folder of photos and a **register**: a spreadsheet with one row per
photo that says which file it is and what it shows. Link the register as **Photos (a register of picture files)**
and each photo appears in the pop-up of its context or find, under the photos from the database (if any).

| Column | Needed? | Headings that are recognised |
|---|---|---|
| The picture file: its name, or its whole path | yes | file, filename, path, photo, image, img, link, url |
| Folder | no; only when the file column holds just the name | folder, directory, location |
| Trench, Context | one of context or find, for the photo to show anywhere | trench; context, unit, locus, layer |
| Find number | | find, sf, small find, object, artefact |
| Caption, Date taken, Taken by, Facing | no | caption, description; date; photographer, by; facing, direction |

**The tick box.** *The file column holds the whole path* is ticked when one column holds folder and name together
(`D:\Keros2018\Photos\TrenchP\IMG_0412.jpg`), and not ticked when the column holds only the name and the folder
is in a column of its own. The program ticks it by looking at the column; change it if it guessed wrong. A web
address in the file column is used as it is.

**How a file is found.** The folders in a register are from the computer it was written on, so a picture is looked
for **by its name**:

1. in the project folder (photos kept beside the models are found without doing anything) and in the photo folders
   you add with *Choose photo folder…*, subfolders included. A photo folder is read where it is, never copied or
   changed;
2. without regard to capitals, and without the extension when the register left it out or wrote another one;
3. when several files have the same name, the one whose folders agree with the end of the registered path wins
   (`…\TrenchP\IMG_0001.jpg` prefers `2018/TrenchP/IMG_0001.jpg`);
4. when that does not decide, the first is taken and the dialog lists the row under *Several files have the same
   name*.

The dialog says what it found (*"412 of 430 photos found; 18 not found"*) and lists the first rows whose file is
missing. A row is never dropped.

**What belongs to what.** A context is matched on trench and number as for every linked table; a cell may name
several (`12, 13, 15`) and the photo then shows in each. A context written without a trench matches that number in
any trench. A find is matched on its number as written (`SF 12` = `sf 12`, but not `12`).

**In the pop-up.** Two photos to a row, with the caption, date, photographer and direction. The first 12 are shown,
with *Show all*. A click opens the photo itself in a new tab. Previews are made small (480 px wide) and kept while
the page is open, so a context with many large camera files still opens at once; the files are not changed.

**Limits of this first version.**

* TIFF, HEIC and raw files are found and listed by name, but a browser cannot draw them.
* A photo folder outside the project is remembered by this browser on this computer. A colleague who opens the
  project sees the folder's name and chooses it once.
* Photos show in the pop-ups of contexts, of finds and (with no database) of models. They are not yet in the Objects
  tab, on layouts or in the archive package.
* Without the File System Access API (Firefox, Safari) only the project folder's pictures are found.
* It was built without a real register to hand: the recognised headings and the matching rules are a first guess.

## Limits

* A table with no context column can still be listed and placed by hand, but it cannot join to the 3D models.
* Matching needs the contexts: with no database connected, rows are kept without a context and the dialog says so.
* One table can be linked as more than one kind.
* Where the data came from and how matching works is in [SOURCES.md](SOURCES.md) (keys are compared as in the
  Table library: case-folded, "012" = "12").
