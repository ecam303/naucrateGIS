# Layout tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Pages for print or publication.

![The layout editor](img/layout.png)

| Button | What it does |
|---|---|
| **Open layout editor** | the page editor |
| **New layout** | a new page with the standard items, from the view as it is now |
| **View as JPG** | the 3D view as it is, as a JPG at twice the screen resolution (no page) |

## Make a map

1. Set up the view and the symbology first: the map and the legend are taken from them.
2. **New layout**. The page has a title, the map, a legend, a scale bar, a north arrow and a caption.
3. Click an item on the page (or in the *Items* list) to select it. Drag to move, handles to resize, arrow keys to nudge.
4. Add **Text**, **Rectangle**, **Picture…**, **Picture from the project…** (saved renders and section pictures) or an
   **Inset map**.
5. Choose the page size and resolution, then export **PNG**, **JPG** or **PDF** (one file, a page per layout page).

**Zoom or move the map on the page:** select the map → *Adjust the map in its frame*. The 3D view is not moved.

The caption notes the scale and the coordinate system. A tilted view has no single scale, and the caption says so:
use *Top view* before *New layout* for a true-to-scale plan.

## Every item on a page

| Item | What it is |
|---|---|
| **Map** | the 3D view as it was when the layout was made. It can be zoomed, moved and turned inside its frame. |
| **Inset map** | a second map with its own view and scale; a locator box on the main map shows where it is |
| **Legend** | the layers that are on, with their classes, taken from the symbology |
| **Scale bar** | lengths of 1, 2 or 5 times a power of ten, the usual round lengths of map scale bars |
| **North arrow** | points to grid north of the map |
| **Title**, **Text**, **Caption** | your own words; the caption notes the scale and the coordinate system |
| **Rectangle** | a box or a frame |
| **Picture…**, logos | a file from your disk |
| **Picture from the project…** | a saved render of a reconstruction, a section picture, or a chart added with *Add chart to layout* |

- Page sizes are A4, A3, A2 and Letter, upright or on the side, at 150, 300 or 600 dpi.
- A project can keep several layouts, and a layout several pages. PDF writes one file with a page per layout page.
- **View as JPG** saves the 3D view as it is, at twice the screen resolution, with labels and a caption but no page.

The editor follows the layout manager of QGIS in how it works; no code of QGIS is used. The PDF is written by the
program itself to the PDF 1.7 standard (ISO 32000-1). ⚠ It has not been checked with an outside validator.
