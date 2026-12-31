-- Invented rows for tests/v0206 (an imaginary Trench A in EPSG:32631). Not real excavation data.

INSERT INTO naucrate.trench (code, name, project, area, geom) VALUES
 ('A', 'Trench A', 'Example Excavation', 'North area', ST_GeomFromText('POLYGON((431199.0 4581299.0, 431206.0 4581299.0, 431206.0 4581306.0, 431199.0 4581306.0, 431199.0 4581299.0))', 32631));
INSERT INTO naucrate.context (trench_id, number, context_type, title, phase, opened, closed, geom) VALUES
 (1, 12, 'deposit', 'Ashy layer', 'Phase 1', '2026-06-01', '2026-06-05', NULL),
 (1, 13, 'fill', 'Pit fill', 'Phase 2', '2026-06-06', '2026-06-08', ST_GeomFromText('POLYGON((431201.0 4581301.0, 431203.0 4581301.0, 431203.0 4581303.0, 431201.0 4581303.0, 431201.0 4581301.0))', 32631));
INSERT INTO naucrate.unit (context_id, number, title, geom) VALUES
 (1, 1, 'first pass', ST_GeomFromText('POLYGON((431200.0 4581300.0, 431202.0 4581300.0, 431202.0 4581304.0, 431200.0 4581304.0, 431200.0 4581300.0))', 32631)),
 (1, 2, 'second pass', ST_GeomFromText('POLYGON((431202.0 4581300.0, 431204.0 4581300.0, 431204.0 4581304.0, 431202.0 4581304.0, 431202.0 4581300.0))', 32631));
INSERT INTO naucrate.stratigraphy (above_id, below_id, relation) VALUES (2, 1, 'above');
INSERT INTO naucrate.find (identifier, context_id, unit_id, category, description, geom) VALUES
 ('SF-A-001', NULL, 1, 'pottery', 'rim sherd', ST_GeomFromText('POINT Z (431201.0 4581301.0 100.02)', 32631)),
 ('SF-A-002', NULL, 2, 'stone', 'flat point, no height', ST_GeomFromText('POINT(431203.0 4581302.0)', 32631)),
 ('SF-A-003', NULL, 2, 'bone', 'sieve find, no position', NULL),
 ('SF-A-004', 2, NULL, 'metal', 'pin', ST_GeomFromText('POINT Z (431202.0 4581302.0 100.61)', 32631));
INSERT INTO naucrate.bag (identifier, unit_id, context_id, material, object_count, weight_g) VALUES
 ('B1', 1, NULL, 'pottery', 40, 610), ('B2', 2, NULL, 'pottery', 25, 300), ('B3', 2, NULL, 'animal bone', 7, 55), ('B4', NULL, 2, 'pottery', 12, 150);
INSERT INTO naucrate.sample (identifier, context_id, sample_type, geom) VALUES ('S-1', 2, 'soil', ST_GeomFromText('POINT Z (431202.5 4581302.5 100.6)', 32631));
INSERT INTO naucrate.photo (context_id, url, caption) VALUES (1, '/img/naucrate_logo.png', 'working shot');
