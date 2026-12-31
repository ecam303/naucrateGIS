# 0003. Edits are stored and replayed, never written into files

Status: accepted (November 2026)

## Context

Cropping, aligning and dividing models are interpretive steps that may need undoing years later; the original photogrammetry must stay intact.

## Decision

Cuts, alignments, links and corrections are stored in the project file (and alignments also in `alignments.3dgis`) and applied every time a model loads. Exports always write new files.

## Consequences

Any step can be undone or re-done; the archive stays original. The project file becomes important: it is backed up (alignments) and its changes are logged (Change log).
