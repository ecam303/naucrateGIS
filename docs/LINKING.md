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

## Limits

* A table with no context column can still be listed and placed by hand, but it cannot join to the 3D models.
* Matching needs the contexts: with no database connected, rows are kept without a context and the dialog says so.
* One table can be linked as more than one kind.
* Where the data came from and how matching works is in [SOURCES.md](SOURCES.md) (keys are compared as in the
  Table library: case-folded, "012" = "12").
