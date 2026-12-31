# Architecture tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Phasing of walls and 3D reconstructions of buildings, kept apart from the recorded data.

| Sub-tab | What it does |
|---|---|
| **Phasing** | paint or lasso parts of an end-of-season model and give them a phase |
| **Create reconstruction** | build walls, roofs and parts from the segments of a trench |
| **Harris matrix** | the order of the wall segments |
| **Renders** | pictures of your reconstructions |

- A reconstruction is a **recipe** (walls from corners or along a line, roofs, stairs, parts from a library), so it can
  be edited later. Purple handles slide a wall; Undo and Redo step through the changes.
- *Render → Save render* keeps a picture, which can be put on a layout page.
- Reconstructions are marked as such everywhere they are shown, with who made them.

![Two walls of the end-of-season model, each given a phase](img/architecture.png)

## Phase the walls

1. The tab lists the **end-of-season models**: a model whose file name has `EoS` and the year in it, such as
   `A_EoS_2026.obj`, is recognised by itself. *Add EoS model…* adds one that is named differently.
2. Type a phase (and, if you like, an event such as "wall added"), then **New segment**.
3. With **Lasso** or **Brush**, colour the part of the model that belongs to it. *Erase* takes colour away again.
4. Repeat for the next phase. Under the model in the list, *Show segmented phases* switches the colours on and off.

In the picture, the long wall of the made-up trench is one segment (Phase 1) and the wall added against it is another
(Phase 2). A segment can be the starting point of a reconstruction: *Build from this*.

## Create reconstruction: the tools

| Tool | What it does |
|---|---|
| **Walls from corners, or along a line** | click the corners, or trace the line of the wall |
| **Curved walls** | a line of points is split into straight and curved pieces, and each curve is fitted with a circle ([Kåsa 1976](references.md#kasa-1976); the splitting follows [Douglas & Peucker 1973](references.md#douglas-peucker-1973)) |
| **Wall thickness from the model** | read from the 3D model under a line clicked along the wall's top |
| **Roofs, stairs, parts from a library** | added to the recipe and edited like the walls |
| **Build from this** | starts a reconstruction from a painted segment |
| **Render**, **Save render** | a picture of the reconstruction, which can go on a layout |

**Wall thickness, and its limit.** The surface is sampled at stations along the line and the wall face is taken where
the surface has dropped by a third of the wall's height; the answer is the middle value of the stations. This follows
no published method. It was checked on made-up walls of known thickness, not against measurements in the field.

## The Harris matrix of the walls

The same kind of drawing as for contexts ([Harris 1979](references.md#harris-1979)): a box is a wall segment, and the lines give their order. The layout
of the boxes and the check that no line runs the wrong way are this program's own.

## What a reconstruction is, and is not

A reconstruction is an interpretation. It is kept apart from the recorded data, marked as a reconstruction wherever it
is shown, and signed with who made it and when. Record your sources in its notes, so that a reader can tell what was
found from what was supposed.
