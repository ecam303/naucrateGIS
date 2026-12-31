# Landscape tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Questions that cross contexts, trenches and sites: where a kind of find occurs, what places share, what lies near a
place. It works on where things are **attested**; counts are shown beside, where there are any.

![Where pottery occurs, by context](img/landscape.png)

| Button | What it does |
|---|---|
| **Finds across places** | distribution of a kind, comparison of places, neighbours of a place |
| **Known sites** | a layer of known sites (a gazetteer): green where this project has data, orange elsewhere |
| **Regional terrain** | the Copernicus 30 m terrain around the site as a DEM |

## The idea: attestations and places

- Every find record becomes an **attestation**: a kind, at a place, in a period.
- **Places nest**: contexts lie inside trenches, trenches inside areas. The same questions can be asked at each scale.
- A place either has a kind or does not. That is safer than counts when places were dug and studied to different depths.

## Finds across places

1. Choose the **Finds** and the column that splits them into kinds (*Kinds from*: fabric, shape, material).
2. *Group places by* context, trench or area. *Period* keeps only the finds of contexts of one period.

| View | What it does |
|---|---|
| **Distribution** | lists the places that have a kind, with counts and shares. **Draw on the map** makes a points layer: one point per place, with the count and the place's name. |
| **Compare places** | tick two or more places to see the kinds they share and the kinds only one has |
| **Neighbours of a place** | choose a place and a distance in metres: the places around it, how far each is, and what they share |

**How alike are two places?** The kinds they share, over all the kinds either of them has ([Jaccard 1912](references.md#jaccard-1912)). 1 means the
same kinds, 0 means none in common. It uses presence only, not counts.

**Limits.**

- A kind missing from a place may not have been looked for there.
- A place with few finds shares little with any other, whatever its date or use.
- Distances are measured on the map, between the middles of the places.

## Known sites

Add your list of sites as a points layer (*Project → Shapes…*), choose it here, say which column holds the name and
which the reference, and press *Mark the sites*. Sites where this project has data are green, the others orange.
Click a site on the map for its reference, with a button that opens it when the reference is a web address or a DOI.

The program ships no gazetteer of its own: the list, and so its references, are yours.

## Regional terrain

Adds the terrain around the middle of the view (or around a whole layer) as a DEM. Points with no height lie on it,
and [Viewshed](analysis.md#viewshed) can use it between sites.

- It is **30 m data** ([Copernicus DEM](references.md#copernicus)): right for a region, metres off within a site.
- It is a model of the surface, so buildings and trees are in it.
- The tiles are fetched from a public map service (Mapterhorn), so this is the one tool that sends something out: the
  area you ask for. They are kept in the project folder and not fetched twice.
- Name the data in anything you publish from it: [Copernicus DEM](references.md#copernicus) GLO-30, ESA / European Union.

More, with sources and limits: [Landscape studies](../LANDSCAPE.md).
