# 0004. Absolute coordinates in files, a local origin on the GPU

Status: accepted (November 2026)

## Context

UTM coordinates (e.g. E 370 000 m) lose precision in the GPU's 32-bit floats (about 3 cm at that size).

## Decision

Files store absolute float64 coordinates; workers subtract a rounded site origin in float64 before writing float32 buffers; the scene works in that local frame.

## Consequences

Sub-millimetre precision on screen; saved projects stay valid if the origin changes. Every save / load converts between the frames (`toAbs`, `toLocal`).
