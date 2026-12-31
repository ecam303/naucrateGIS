# Example tables for "Link your data"

Three small invented tables, to see how linking works before using your own (docs/LINKING.md):

| File | Link it as | What it then feeds |
|---|---|---|
| `finds_by_context.csv` | Finds counted by context | Bulk finds (sherds summed on the context polygons, split by fabric), the Charts tab, the Lasso, Correlations |
| `objects.csv` | Objects | the Objects tab: the row whose find number is the model's is shown beside the model |
| `samples.csv` | Samples | the Sections tab (Micromorphology): the sample list, placed by E / N / Z |

Add them with *Project → Data → Tables… → Add files…*, then press *Link a table…* (in the tab) or use *Linked data* in the
Tables pane. The trench and context numbers are made up: with your own database they will match nothing, which is a good
way to see what the check says about rows that find no context.
