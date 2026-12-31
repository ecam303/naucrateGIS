# Symbology tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

How layers are coloured and labelled.

![Finds coloured by category](img/symbology.png)

## Colour a layer by a column

1. Open the **Symbology** tab and choose the layer.
2. *Colour by*:

| Choice | Result |
|---|---|
| **Single colour** | every feature the same |
| **Categories** | one colour per value of a column (pottery, bone, stone…) |
| **Graduated** | classes of a number (weight, count), with a colour ramp; choose the number of classes and the method |

3. Tick boxes in the list switch single classes on and off. The legend follows, and goes onto layouts.

## The class methods of Graduated

| Method | How the classes are cut | Good for |
|---|---|---|
| **Quantile** | the same number of features in each class | skewed numbers: every colour is used |
| **Equal interval** | classes of the same width | numbers people know, such as percentages |
| **Natural breaks** | where the values themselves fall into groups ([Jenks 1967](references.md#jenks-1967)) | showing real groupings |
| **Standard deviation** | by distance from the mean | showing what is above and below the usual |
| **Geometric intervals** | class widths that grow step by step | skewed values that span several orders of size |
| **Defined interval** | classes of a width you type (*Class width*) | round numbers of your choosing |
| **Manual** | breaks you type under *Class breaks* | thresholds that mean something |

- Typing breaks switches the method to Manual. The lowest and highest value are added for you, so three breaks make
  four classes.
- *Saved breaks* keeps a set of breaks for reuse. Two sets come with the program, for lead and for copper in soil in
  ppm. They are working values from one project's metals specialist, not a published standard: check them against
  your own background values before you use them.
- The colour ramps are ColorBrewer's ([Harrower & Brewer 2003](references.md#harrower-brewer-2003)).
- The method changes the map as much as the data does. Say which you used in the caption.

## Other choices in the pane

| Setting | What it does |
|---|---|
| *Transparency* | lets the models show through |
| *Point size (cm)* | the size of points on the ground |
| *Same size on screen at any zoom* | keeps points visible from far away |
| *Fill polygons* | filled, or outlines only |
| *Picture…* beside a class | draws its points as a small picture |

## DEMs and other rasters

Choose a DEM in the tab's *Layer* box to colour its heights: click a palette, and *Turn the palette round* swaps high and low. The legend on a layout uses the palette you pick.

| Palette | Source |
|---|---|
| Terrain | the program's first relief colours |
| [Viridis, Magma, Inferno, Plasma](references.md#matplotlib-maps) | the matplotlib colour maps |
| Cividis | [Nuñez et al. 2018](references.md#nunez-2018), made for colour-blind readers |
| Turbo | [Mikhailov 2019](references.md#mikhailov-2019) |
| Spectral | [Harrower & Brewer 2003](references.md#harrower-brewer-2003) |
| Cool-warm | [Moreland 2009](references.md#moreland-2009) |

[Viridis, Magma, Inferno, Plasma](references.md#matplotlib-maps) and Cividis keep their steps even to the eye; Viridis and Cividis stay readable with colour-blindness.
⚠ The colours of these palettes were entered by hand and are not yet compared with the original tables.

## Labels

- *Label field* in the pane chooses the column a layer is labelled with.
- **Labels on** switches the labels of the layer chosen in the *Layer* box; **Model labels (context)** labels the
  models with their context.
- Drag a label to move it. **Reset moved labels** puts them back.
