-- A read-only PostgreSQL login for web3dgis.
-- Run once, as a database administrator, in the Keros database (psql or pgAdmin):
--   psql -h <server> -U <admin> -d <dbname> -f create_readonly_role.sql
-- Then put the role name in config.toml ([database] user = "web3dgis_ro") and keep its password in the
-- WEB3DGIS_DB_PASSWORD environment variable (start_web3dgis.ps1 asks for it).
--
-- What it can do: log in, look at the tables and views of the schemas below, and read them.
-- What it cannot: change, add or delete anything, create objects, or touch other databases.
-- (web3dgis also opens every connection read-only, so this is a second lock, on the server side.)

-- 1. change the password before running!
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'web3dgis_ro') THEN
    CREATE ROLE web3dgis_ro LOGIN PASSWORD 'CHANGE-ME-FIRST' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;

-- 2. read-only everywhere by default, even if a grant is added later
ALTER ROLE web3dgis_ro SET default_transaction_read_only = on;

-- 3. connect, and read every table / view / sequence-free object of the user schemas
DO $$
DECLARE s text;
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO web3dgis_ro', current_database());
  FOR s IN SELECT nspname FROM pg_namespace
           WHERE nspname NOT LIKE 'pg\_%' AND nspname NOT IN ('information_schema') LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO web3dgis_ro', s);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO web3dgis_ro', s);
    -- tables created later by the current user are readable too
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT ON TABLES TO web3dgis_ro', s);
  END LOOP;
END $$;

-- 4. check: this should list the schemas the role can read
-- SELECT nspname FROM pg_namespace WHERE has_schema_privilege('web3dgis_ro', nspname, 'USAGE') AND nspname NOT LIKE 'pg\_%';
