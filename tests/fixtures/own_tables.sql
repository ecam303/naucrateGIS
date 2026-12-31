-- A small database of its own design (no starter tables, no Keros tables) for the "Describe my tables" tests.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TABLE deposits (gid serial PRIMARY KEY, area text, su_no text, name text, notes text, phase text);
INSERT INTO deposits(area,su_no,name,notes,phase) VALUES ('A','012','Floor','trampled earth','EBA2'),('A','13','Wall fill','stony','EBA2'),('B','004','Pit fill','ashy','EBA1');
CREATE TABLE small_finds (sf_id serial PRIMARY KEY, sf_no text, kind text, fabric text, su text, area text, geom geometry(PointZ,32635));
INSERT INTO small_finds(sf_no,kind,fabric,su,area,geom) VALUES ('SF1','bowl','coarse','12','A',ST_SetSRID(ST_MakePoint(500000,4100000,10),32635)),('SF2','obsidian blade','obs','4','B',ST_SetSRID(ST_MakePoint(500002,4100001,11),32635));
