# Charts tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Charts of finds per context, trench, area or phase, with the numbers beside the picture. Nothing needs to be drawn on
the map first.

![The Charts tab](img/charts.png)

## The three steps

| Step | Choose |
|---|---|
| **1. Data** | where the counts come from, the material, and what to break it down by |
| **2. Group by** | one row per context, trench, area or phase; leave out units with few finds |
| **3. Chart** | the kind of chart, below |

**Where the counts come from**

| Source | What it is |
|---|---|
| **Database finds** | the bulk-find sources of your set-up (pottery by fabric, by shape, by weight, and the others). The sub-units are added up into their context. |
| **My analyses** | the Bulk-finds analyses already in the project, such as soil chemistry or bone from a table |
| **A table of the project** | a spreadsheet you added: choose the column to break down by, the column that says where, and count rows or add up a number |

## The charts

| Chart | What it shows | How to read it | Source |
|---|---|---|---|
| **Composition** | 100 % bars: what each unit is made of | Compare the bands between units. A unit with few finds has a noisy bar. | |
| **Compare groups** | the same kinds side by side for chosen units, as shares in % | For comparing two or three units directly. | |
| **Diversity** | richness, Shannon H′, Simpson 1 − D and evenness per unit | Light bars mark units with fewer than 30 counted: too few to trust. | [Shannon 1948](references.md#shannon-1948); [Simpson 1949](references.md#simpson-1949); [Pielou 1966](references.md#pielou-1966) |
| **Rarefaction** | the number of kinds expected if every unit were sampled at the same size | A curve that is still rising means more digging would find more kinds. Compare units at the same number of finds, not at their ends. | [Hurlbert 1971](references.md#hurlbert-1971) |
| **Cross-table** | two columns against each other (fabric × vessel shape) as a heat map | Red cells hold more than chance would put there, blue fewer. The line under it gives χ², the p-value and Cramér's V (the strength of the link, 0 to 1). | [Pearson 1900](references.md#pearson-1900); [Cramér 1946](references.md#cramer-1946) |
| **Pie charts** | one pie per unit | For a few kinds and a few units only. | |
| **Box plot** | the spread of a reading (for example lead in ppm) per unit | The box holds the middle half, the line is the median, the whiskers reach the furthest reading within 1.5 box heights, dots are readings beyond. Needs a table of readings. | [Tukey 1977](references.md#tukey-1977) |

**The diversity measures**

- **Richness** is the number of kinds. It rises with the size of the sample, which is why rarefaction exists.
- **Shannon H′** gives rare kinds less weight than common ones. 0 means one kind only.
- **Simpson 1 − D** is the chance that two finds picked at random are of different kinds. The common kinds dominate it.
- **Evenness** is how equal the shares are, whatever the number of kinds.

**The cross-table's warning.** The chi-square test needs enough finds in each cell. When more than a fifth of the
cells expect fewer than five, the screen warns that the p-value is not reliable.

## Around the chart

- *About this chart* says in words what the chart shows and how to read it.
- *Areas* groups several trenches under one name, for charts per area.
- The title, the font, the colours of the kinds and the place of the legend can be changed.
- **Save picture**, **Save numbers (CSV)**, or **Add chart to layout**.
- **Save chart** keeps the chart with its choices in the project.

## Limits

- A chart shows what was counted. A kind that was not recorded in a unit is not the same as a kind that was absent.
- Shares add to 100 %: when one kind rises the others fall by arithmetic alone.
- The made-up site's chart shows invented counts: it illustrates the tool, not a result.
