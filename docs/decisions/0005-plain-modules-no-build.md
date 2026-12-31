# 0005. Plain ES modules, no framework, no build step

Status: accepted (November 2026)

## Context

The software must be maintainable by a small archaeological team for many years and run offline in the field.

## Decision

Plain JavaScript modules loaded directly by the browser, three.js and the other libraries bundled in `app/vendor/`, Python standard library plus psycopg for the server.

## Consequences

Nothing to install but Python; no toolchain to keep up to date; works offline. `main.js` is large and will be split by tool.
