# 0007. Detail by distance by vertex clustering in the browser

Status: accepted (November 2026)

## Context

Large projects draw millions of triangles even when most models are small on screen. A proper level-of-detail cache needs a conversion step and disk storage.

## Decision

As a first step, heavy meshes far away swap to a coarse triangle list made in the browser by vertex clustering, sharing the same vertices and texture (only an index buffer is added). Exact work always uses the full triangles.

## Consequences

Smoother large scenes now, with no files written. The first load is not faster; that needs the planned on-disk cache (compressed glTF).
