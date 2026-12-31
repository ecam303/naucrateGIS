# Annotations tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Notes pinned on the site.

![A note on a context](img/annotations.png)

1. **Add note**, then click the spot: on a model, a polygon, a line or a find.
2. Type a title, the note and your name. The date is added.
3. The note appears on the site and in the list on the right, with what it is on (trench and context).

- *Mark done* closes a note; the list can show all, open or done, and be searched.
- **Export CSV** writes a table of every note; **Export as a layer…** saves them as points (shapefile, GeoPackage,
  GeoJSON or CSV).
- Notes are kept in the project as a points layer, so they can be styled and put on a layout.

## What a note records

| Field | Filled by |
|---|---|
| Title, note | you |
| Written by | you |
| Date | the program |
| Open / done | *Mark done* |
| What it is on, trench, context, coordinates | the program, from the spot you clicked |

The CSV follows the usual rules ([RFC 4180](references.md#rfc-4180)) and is written so that Excel reads Greek and other non-English letters.
Notes are original to this program; the open / done state follows the common way of tracking comments.
