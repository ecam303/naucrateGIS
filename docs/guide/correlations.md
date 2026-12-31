# Correlations tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Is there a link between two things measured per context?

The first package is **soil chemistry and finds**: where an element is high, which finds go with it, and an element
against elevation. Choices are on the left; the numbers and a plain-English reading are on the right, with the method
written out under the chart.

![Phosphorus per context, highest first, and where the samples were taken](img/correlations.png)

## What you need

- **Readings**: a table of the project (*Project → Tables…*), one row per soil sample, with a column that says where
  it was taken and one number column per element. A reading written `<5` (below the detection limit) is left out or
  counted as half: your choice.
- **Finds**: the bulk finds of the database, or a table of the project with its own place and kind columns.
- How to link a table to contexts or samples: [Linking your data](../LINKING.md).

## The steps

1. **Chemistry readings**: the table, the column that places each sample, and the elements to use.
2. **Put them in units**: one value per context, trench or area. Several samples in a unit give their middle value
   (the median) by default; the mean or the highest can be chosen.
3. **Finds**: the database's finds, or a table.
4. Choose the question on the right.

## The five questions

| Question | What you see | How it is tested | Source |
|---|---|---|---|
| **Where is it high?** | the units in order of the element, and where the samples were taken | no test: a ranked list and a map | |
| **Which finds at low, middle and high?** | the finds of the units with low, middle and high values, side by side | no test: the three groups are shown for comparison | |
| **What finds go with high values?** | for each kind of find, whether the high units hold more of it than the rest | the high units against the rest by ranks; presence against absence by an exact test | [Mann & Whitney 1947](references.md#mann-whitney-1947); [Fisher 1922](references.md#fisher-1922) |
| **Everything against everything** | every element against every kind of find, as a table of links | rank correlation, with a p-value from 4999 random shuffles | [Spearman 1904](references.md#spearman-1904); [Phipson & Smyth 2010](references.md#phipson-smyth-2010) |
| **Does it change with height?** | the element against the elevation of its samples | rank correlation, as above | [Spearman 1904](references.md#spearman-1904) |

## Why these methods

| Choice | Reason |
|---|---|
| Rank-based statistics | Counts and chemical readings are skewed. Ranks do not assume a bell curve and are valid for small groups. Small groups are tested by shuffling; large ones with the normal curve ([Abramowitz & Stegun 1964](references.md#abramowitz-stegun-1964)). |
| "High" is the top quarter, the top third, above the median, one standard deviation above the mean, or a number you type | Quantiles do not assume a bell curve. |
| A unit with samples but no finds is left out | The unit may simply not have been studied. Calling it "zero finds" would invent an absence. |
| Adjusted p-values ("q") | 150 tests give about 7 "hits" at p < 0.05 by luck alone ([Benjamini & Hochberg 1995](references.md#benjamini-hochberg-1995)). |
| Every result is checked as a share and as a count | Shares add to 100 %, so when one kind rises the others fall by arithmetic. Counts grow with the soil dug. A link under both is far more trustworthy. |
| An odds ratio with 0.5 added to every cell when a cell is empty | So that an empty cell does not give an infinite ratio ([Haldane 1955](references.md#haldane-1955)). |

## How to read a result

- **rho** runs from −1 to +1. Near 0 means no link; the sign says whether the two rise together or one falls as the
  other rises.
- **p** is how often chance alone gives a link this strong. **q** is the same after allowing for the number of tests:
  read q, not p, when many things were tested.
- The **effect** of a comparison (−1 to +1) says how much higher the high units are, not only whether they differ.

## Limits

- Few units and many kinds: a result is a lead to check, not a finding.
- Neighbouring samples resemble each other, so the p-values describe these samples, not the whole site.
- Elevation also tracks layers (deeper is usually older), so a trend with height may be a layer boundary.
- A correlation says two things go together in this data. It does not say why.

In the picture the made-up site's phosphorus is high in four contexts. That pattern was **planted** in the invented
numbers so that the tab has something to show.

More, with the planned packages: [Correlations](../CORRELATIONS.md).
