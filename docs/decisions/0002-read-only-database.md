# 0002. The viewer never writes to the database

Status: accepted (November 2026)

## Context

The Keros CIF database is the archive of record, edited through its own recording system. A viewer bug must never be able to corrupt it.

## Decision

Every session is opened read-only; the browser never sends SQL, only names of layers and fields that `config.toml` defines; values are bound parameters. Corrections (geometry fixes) leave as a reviewed SQL file for Ikaros.

## Consequences

Safe by construction, even when logged in as a powerful user. Writing back (spaces, fixes) needs a separate, reviewed path.
