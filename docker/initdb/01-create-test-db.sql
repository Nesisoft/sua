-- Runs once when the Postgres data volume is first initialised.
-- The primary `sua` database is created by POSTGRES_DB; this adds the test DB.
CREATE DATABASE sua_test;
