-- Dedicated, least-privilege database role for the intel service.
--
-- The service shares Tango's PostgreSQL. With this role it owns the `intel`
-- schema and can touch only the Tango tables it needs:
--
--   read   orgs, assets                      org scoping, asset services
--   read   users, api_keys (listed columns)  verifying callers' JWTs / API keys;
--                                           never users.password_hash
--   write  vulnerabilities                   CVE matches become Tango findings
--
-- Run once, as the database owner, after Tango has started at least once (its
-- tables must exist). Safe to re-run; it also takes over an `intel` schema the
-- service created earlier under Tango's own user.
--
--   psql "$TANGO_DATABASE_URL" -v intel_password="$(openssl rand -hex 24)" \
--        -f surveillance_mcp/deploy/intel_role.sql
--
-- Then point the service at it: DATABASE_URL=postgres://intel_svc:<password>@<host>/<db>
--
-- pgvector: CREATE EXTENSION needs a privileged user, so on a server that has
-- pgvector, create it here (below) or semantic search stays off; full-text
-- search works either way.

\set ON_ERROR_STOP on

SELECT format('CREATE ROLE intel_svc LOGIN PASSWORD %L', :'intel_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'intel_svc') \gexec
ALTER ROLE intel_svc PASSWORD :'intel_password';

-- The intel schema and everything already in it belong to the role.
CREATE SCHEMA IF NOT EXISTS intel;
ALTER SCHEMA intel OWNER TO intel_svc;
DO $$
DECLARE r record;
BEGIN
    -- ALTER TABLE ... OWNER also moves the table's indexes and owned sequences.
    FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'intel' LOOP
        EXECUTE format('ALTER TABLE intel.%I OWNER TO intel_svc', r.tablename);
    END LOOP;
END
$$;

-- In the intel schema: the service's connections search only `intel`, so the
-- vector type must live there (where the service itself would create it).
SELECT 'CREATE EXTENSION IF NOT EXISTS vector SCHEMA intel'
WHERE EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') \gexec
SELECT format('pgvector is installed in schema %I, not intel: semantic search stays off '
              'unless it is moved (ALTER EXTENSION vector SET SCHEMA intel)', n.nspname) AS warning
FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
WHERE e.extname = 'vector' AND n.nspname <> 'intel';

-- Tango's tables: nothing beyond what the service reads and writes.
GRANT USAGE ON SCHEMA public TO intel_svc;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM intel_svc;
GRANT SELECT ON public.orgs, public.assets TO intel_svc;
GRANT SELECT (uuid, email, role, org_uuid, status) ON public.users TO intel_svc;
GRANT SELECT (key_prefix, key_hash, org_uuid, created_by_uuid, permission, expires_at, is_revoked)
    ON public.api_keys TO intel_svc;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.vulnerabilities TO intel_svc;
SELECT format('GRANT USAGE ON SEQUENCE %s TO intel_svc', pg_get_serial_sequence('public.vulnerabilities', 'id'))
WHERE pg_get_serial_sequence('public.vulnerabilities', 'id') IS NOT NULL \gexec
