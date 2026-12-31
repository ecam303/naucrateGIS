# Query tab

[Guide home](README.md) · [Get started](getting-started.md) · [The screen](the-screen.md) · [References](references.md)

Ask a question of a layer and see the answer on the site.

![The Query builder](img/query.png)

1. Choose the **Layer**.
2. Build a condition: a column, a comparison (`=`, `<`, *contains*…) and a value. **+ condition** adds more; choose
   AND or OR in front of each extra one (AND is worked out before OR).
3. *Show as*:

| Choice | Result |
|---|---|
| **Only matching features** | the layer shows only the matches, until you clear the filter (the × beside it in the list) |
| **Matching features as a new layer** | the matches become a layer of their own, with a colour you choose |
| **Filter models** | only the models of the matching records are shown |
| **Highlight models** | all models stay, the matching ones are coloured |

4. **Apply**. The query is listed under *Layers* and saved with the project; give it a name to find it again.

- *Link to models via column* chooses the column of the layer whose values are the keys of the models, for *Filter models* and *Highlight models*.
- Tables of the project (spreadsheets you added) can be asked the same way.
- "Only matching features" is what ArcGIS Pro calls a definition query. Tools that say they use *the finds shown on
  the map*, such as Find density, then count the matches only.
- A database layer returns at most 50,000 rows for one request (the `max_features` setting of the installation).

A query filters; it calculates nothing, so there is no method to cite.
