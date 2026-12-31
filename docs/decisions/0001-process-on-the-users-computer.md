# 0001. Process models on the user's own computer

Status: accepted (November 2026)

## Context

Keros has thousands of photogrammetric models (OBJ + texture, up to hundreds of MB each). Uploading them to a server for viewing would be slow, costly and duplicate the archive.

## Decision

The browser reads the models directly from disk (File System Access API) and parses them in Web Workers; the local server only serves the app and database records.

## Consequences

Fast for the user with a decent computer, no copies of the archive. Weak computers struggle with large projects: addressed by detail by distance now, and by a planned server-prepared light viewer (3D Tiles) later. Chrome or Edge is needed for saving into folders.
