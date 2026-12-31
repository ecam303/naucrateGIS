# Correlations (soil chemistry and finds)

The Correlations tab asks whether two things go together: where an element is high, which finds go with it, and whether
it changes with height. The statistics are in `app/js/corr.js` (plain functions, tested against known values); the tab is
`app/js/corrtab.js`.

## What you need
- **Readings**: a table in the project (Data → Tables…, from CSV or Excel). One row per sample, a column that places it
  (the database's ASU or context id, a context number plus a trench column, or a trench code), optional X, Y and elevation
  columns, and one numeric column per element. A reading written `<5` (below the detection limit) is left out or counted as half.
- **Finds**: any `[bulk.*]` source of the database (for special finds by category install `special_finds` from
  `keros_extra_bulk.toml` with `python add_bulk_sources.py`), or a table of the project (its own place and kind columns).

The database this tab was first written for records only where a soil sample was taken, not its element values, so the
readings come from the laboratory's results spreadsheet.

## Method, and why
| Step | Choice | Reason |
|---|---|---|
| Units | context, trench or area; several samples in a unit by median (or mean, or highest) | Samples and finds must be compared in the same place; the median is not pulled by one extreme sample |
| Unit with samples but no finds | left out (the minimum is a setting) | A unit may simply not have been studied; treating it as "zero finds" would invent an absence |
| High | top quarter / third / above the median / 1 SD above the mean / a number | Archaeological readings are skewed; quantiles do not assume a bell curve |
| Compare high with the rest | Mann-Whitney (rank-biserial effect, −1…+1); Fisher exact on presence/absence | Rank-based and valid for small groups; small groups use permutation |
| Element against find or elevation | Spearman rho, p by permutation (4999) | Monotone, not only straight-line, links; no distribution assumption |
| Many tests | Benjamini-Hochberg q | 150 tests give about 7 "hits" at p < 0.05 by luck alone |
| Shares and counts | every result is checked under both | Shares add to 100 %: when one kind rises the others fall by arithmetic. Counts grow with soil dug. A link under both is far more trustworthy |

## Limits
- Few units and many kinds: a result is a lead to check, not a finding.
- Neighbouring samples resemble each other, so p-values describe these samples, not the whole site.
- Elevation also tracks layers (deeper = older); a trend may be a layer boundary.
- A link is not a cause.

## Planned packages
Co-occurrence of two finds (odds ratio, heat map); spatial association (cross-K with random-label test); group comparison
(Kruskal-Wallis with post-hoc test); a spatial surface (interpolation and Moran's I) coloured onto the models.
