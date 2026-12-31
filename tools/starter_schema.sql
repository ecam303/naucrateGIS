-- SPDX-License-Identifier: GPL-3.0-or-later
-- Naucrate GIS: starter tables for an excavation database (schema "naucrate").
--
-- For a NEW, empty PostgreSQL / PostGIS database. Nothing here belongs to any one project: it is the
-- ordinary single-context recording structure (trench > context > sub-unit, finds, bags, samples,
-- photos, stratigraphic relations). Naucrate GIS recognises the schema by itself and shows it with
-- pop-ups, the Harris matrix, bulk finds and the trench list, without any config.toml editing
-- (profiles/starter.toml holds the layer definitions).
--
-- Run it ONE of two ways (as a role that may create tables; the viewer itself only ever reads):
--   python server.py --create-starter-tables --srid 32635
--   psql -d mydatabase -v SRID=32635 -f tools/starter_schema.sql
-- SRID = the EPSG code of your site grid in metres (a UTM zone, a national grid...).
--
-- Geometry columns accept 2D or 3D shapes of the one grid (a CHECK refuses another SRID): flat polygons are draped on the 3D models, finds without a
-- height get an estimated one (the pop-up says so). Running the file again changes nothing that exists.
--
-- Method notes: single-context recording and the stratigraphic matrix follow Harris, E.C. (1989)
-- Principles of Archaeological Stratigraphy, 2nd ed., Academic Press. Column names are plain English,
-- not taken from any existing recording system.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA IF NOT EXISTS naucrate;

-- The grid every geometry is in, written once here so the viewer can offer it for new projects.
CREATE TABLE IF NOT EXISTS naucrate.settings (key text PRIMARY KEY, value text);
INSERT INTO naucrate.settings (key, value) VALUES ('srid', (:SRID)::text) ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS naucrate.trench (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code        text NOT NULL UNIQUE,              -- short code used in model names and keys: A, P, T12
    name        text,
    project     text,                              -- Contents groups trenches by project > area
    area        text,
    description text,
    geom        geometry CHECK (ST_SRID(geom) = :SRID)          -- outline of the trench
);

CREATE TABLE IF NOT EXISTS naucrate.context (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trench_id      bigint NOT NULL REFERENCES naucrate.trench (id),
    number         integer NOT NULL,               -- context number, unique within its trench
    context_type   text,                           -- deposit, fill, cut, structure, surface...
    title          text,
    description    text,
    interpretation text,
    phase          text,
    status         text,
    opened         date,                           -- first and last day of excavation (Timeline, End of season)
    closed         date,
    geom           geometry CHECK (ST_SRID(geom) = :SRID),      -- outline (optional: else its sub-units' outlines are used)
    UNIQUE (trench_id, number)
);

-- The part of a context dug and recorded at one time (a spit, a sampling unit, a pass).
CREATE TABLE IF NOT EXISTS naucrate.unit (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    context_id  bigint NOT NULL REFERENCES naucrate.context (id) ON DELETE CASCADE,
    number      integer NOT NULL,                  -- unique within its context: context 43, sub-unit 1 = "43*1"
    title       text,
    description text,
    opened      date,
    closed      date,
    geom        geometry CHECK (ST_SRID(geom) = :SRID),
    UNIQUE (context_id, number)
);

-- One row = "above_id is later than (lies over, cuts, fills) below_id".
CREATE TABLE IF NOT EXISTS naucrate.stratigraphy (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    above_id  bigint NOT NULL REFERENCES naucrate.context (id) ON DELETE CASCADE,
    below_id  bigint NOT NULL REFERENCES naucrate.context (id) ON DELETE CASCADE,
    relation  text NOT NULL DEFAULT 'above',       -- above, cuts, fills, abuts, equals...
    CHECK (above_id <> below_id),
    UNIQUE (above_id, below_id)
);

-- Finds recorded one by one with a position ("small finds", "special finds").
CREATE TABLE IF NOT EXISTS naucrate.find (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    identifier  text NOT NULL UNIQUE,              -- SF-A-0012
    context_id  bigint REFERENCES naucrate.context (id),
    unit_id     bigint REFERENCES naucrate.unit (id),
    category    text,                              -- pottery, stone, metal, bone...
    material    text,
    object_type text,
    description text,
    date_found  date,
    length_mm   numeric, width_mm numeric, height_mm numeric, weight_g numeric,
    geom        geometry CHECK (ST_SRID(geom) = :SRID)          -- point; a missing height or position is estimated in the viewer
);

-- Bulk finds: one row per bag (or per material in a bag) with a count and / or a weight.
CREATE TABLE IF NOT EXISTS naucrate.bag (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    identifier     text,
    context_id     bigint REFERENCES naucrate.context (id),
    unit_id        bigint REFERENCES naucrate.unit (id),
    material       text NOT NULL,                  -- pottery, obsidian, animal bone, shell...
    object_count   integer,
    weight_g       numeric,
    date_collected date,
    notes          text,
    CHECK (context_id IS NOT NULL OR unit_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS naucrate.sample (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    identifier  text NOT NULL UNIQUE,
    context_id  bigint REFERENCES naucrate.context (id),
    unit_id     bigint REFERENCES naucrate.unit (id),
    sample_type text,                              -- soil, charcoal, flotation, micromorphology...
    description text,
    date_taken  date,
    geom        geometry CHECK (ST_SRID(geom) = :SRID)
);

-- Photos are files somewhere else (a web address the browser can open); the database keeps the link.
CREATE TABLE IF NOT EXISTS naucrate.photo (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    context_id    bigint REFERENCES naucrate.context (id) ON DELETE CASCADE,
    unit_id       bigint REFERENCES naucrate.unit (id) ON DELETE CASCADE,
    find_id       bigint REFERENCES naucrate.find (id) ON DELETE CASCADE,
    url           text NOT NULL,                   -- full-size image
    thumbnail_url text,                            -- small version (else the full one is used)
    caption       text,
    taken         date
);

CREATE TABLE IF NOT EXISTS naucrate.topo_point (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code        text,
    description text,
    geom        geometry CHECK (ST_SRID(geom) = :SRID)
);

CREATE INDEX IF NOT EXISTS trench_geom_idx     ON naucrate.trench USING gist (geom);
CREATE INDEX IF NOT EXISTS context_geom_idx    ON naucrate.context USING gist (geom);
CREATE INDEX IF NOT EXISTS unit_geom_idx       ON naucrate.unit USING gist (geom);
CREATE INDEX IF NOT EXISTS find_geom_idx       ON naucrate.find USING gist (geom);
CREATE INDEX IF NOT EXISTS sample_geom_idx     ON naucrate.sample USING gist (geom);
CREATE INDEX IF NOT EXISTS topo_point_geom_idx ON naucrate.topo_point USING gist (geom);
CREATE INDEX IF NOT EXISTS unit_context_idx    ON naucrate.unit (context_id);
CREATE INDEX IF NOT EXISTS find_context_idx    ON naucrate.find (context_id);
CREATE INDEX IF NOT EXISTS find_unit_idx       ON naucrate.find (unit_id);
CREATE INDEX IF NOT EXISTS bag_context_idx     ON naucrate.bag (context_id);
CREATE INDEX IF NOT EXISTS bag_unit_idx        ON naucrate.bag (unit_id);
CREATE INDEX IF NOT EXISTS photo_context_idx   ON naucrate.photo (context_id);
CREATE INDEX IF NOT EXISTS photo_find_idx      ON naucrate.photo (find_id);
