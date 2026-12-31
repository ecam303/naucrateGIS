# The screen

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

![The whole screen](img/overview.png)

| Part | Where | What it does |
|---|---|---|
| **Tabs and their buttons** | top | each tab shows its tools in the strip under it |
| **Models** | left, top | your models in groups; tick to show, click the magnifier to zoom |
| **Layers** | left, below | database layers, queries, shapes and rasters; tick to show |
| **The 3D view** | middle | everything in one scene |
| **The pane** | right | the settings of the tool you are using |
| **Status line** | bottom | models shown and in memory, triangles, graphics memory |

## Moving in the 3D view

| Do | Result |
|---|---|
| Drag | turn the view |
| Right-drag | move the view |
| Scroll | zoom towards the pointer |
| **F** | zoom to everything visible |
| **Z** | zoom to the last clicked model or feature |
| *Top view* | look straight down (plan view) |
| The round navigator, bottom right | turn, move and zoom with buttons |
| The scale bar, bottom left | shows a round length (say "≈ 2 m") that changes as you move. It is true at the point the view looks at; nearer things look larger. Switch it off under *Settings* |

## The Models list

- *Group by* chooses how models are grouped (by project and area, by trench…).
- Open a trench to see its contexts as a **List** or as a **Harris matrix**.

![The Harris matrix of a trench](img/harris_matrix.png)

- The matrix is the Harris matrix ([Harris 1979](references.md#harris-1979)): a box is a context and a line means "lies over". Colours follow the phase. Click a context to show or
  hide its model.
- Drag a group name to reorder the groups; right-click → *Hide group from project* removes a group from the list
  without touching its files.

## The Layers panel

- Each list (database layers, queries, shapes, rasters) has its own groups: **＋ group**, or right-click → *Move to group*.
- A layer marked *not loaded yet* is read from the database when you tick it.
- Right-click a raster → *Properties* shows its size, cell size, heights and a histogram.

## Records: pop-ups

*Analysis → Identify*, then click a model, a polygon or a find.

![A pop-up](img/popup.png)

The pop-up shows the record, photos when the database has them, and a button to open the context it belongs to.
Drag a pop-up by its title to move it out of the way.

## Room to see

- The **◂ ▸** buttons at the edges hide the side panels. Keys **1** and **2** do the same for the left and right panel; **0** hides or shows both.
- The eye at the right of the tabs hides the tools.

## Undo

**Ctrl+Z** and **Ctrl+Y** step back and forward through changes to layers, shapes, layouts and reconstructions.
Moves of models, the camera and Settings are not undone this way.

## Search

**Ctrl+K**: type to jump to a tab, start a tool, zoom to a model, or open a context or find.

## Help inside the program

The **?** at the right of the tabs opens short answers to "how do I…", searched by any word, with the topics of the
tab you are on first.

![The help panel](img/help_panel.png)
