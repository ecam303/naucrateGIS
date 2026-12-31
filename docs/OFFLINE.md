# Offline copy of the database

For the field, a train, or a VPN that has dropped: the viewer can show the layers, contexts, finds and Harris matrix
**without** the PostgreSQL server.

**Make it** (while connected): Contents → *Database* → *Offline copy* → **Make / update the offline copy**. It reads every
layer once (a few seconds to a minute), and keeps the answers in `snapshot.local.sqlite` next to `config.toml`.
Updates of the program never replace that file; it is not part of the repository.

**It keeps growing:** once a copy exists, what you look at while connected (a find's record, related rows, a filtered list)
is added to it automatically, so it matches how you really use the project.

**Using it:**
- If the server cannot be reached, the viewer switches to the copy by itself: the Database pill turns amber
  (*offline copy · date*) and a message says when the copy was made.
- **Work offline** (tick box) uses the copy even when the server is reachable, e.g. on a slow connection.
- A filter that was never asked before is answered from the stored full layer with the same rules as the database
  (`=`, `contains`, `<`, `in`, null checks, and/or).
- Something never kept says so plainly ("offline: this was not kept in the offline copy").

**Limits (on purpose):** it is a read-only picture of the database at the time it was made. Nothing can be changed offline,
and it is not updated until you press the button (or look at things while connected). Features beyond the server's
`max_features` limit are cut as they are online. The copy is a plain SQLite file; delete it with the *Delete* button or by hand.
Layers are stored for the map grid (EPSG) of the project they were made with.


## Field models (models kept on the device)

The offline copy above holds the database. The 3D models are not in it and are not on the web, only in the model folders.
For a supervisor on site (tablet, no access to those folders) there is a second, separate piece: **Project → Field models…**.

**In the lab, with the model folders open:** Field models… → tick the trench(es) → tick the models to keep → choose a texture
size (2048 or 4096 suits a tablet) → *Cache the chosen models*. Each model is loaded once and kept in the browser's own storage,
together with a copy of the project (layers, symbology, links, views). *Clear the current model cache first* empties the cache
before starting.

**On site:** Field models… → *Open field models*. The project opens with no folders; the models come from the device, the records,
polygons and points from the database over the site wifi (or from the offline copy). Saving keeps the project copy on the device.

**Limits (on purpose):** only the chosen models are there. Rasters and other files kept in the project folder are not. A model
that has been removed from the cache says so and is never replaced by something else. Field models are never trimmed to make room;
*Clear cache* in Settings removes them. The storage belongs to one browser on one device. On an iPad, add the page to the Home
Screen first: Safari can free the storage of a site not opened for a week.
