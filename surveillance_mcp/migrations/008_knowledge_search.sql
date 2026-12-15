-- Knowledge-graph search (Phase 3).
--
-- Full-text search works on every PostgreSQL: a generated tsvector per node
-- table with a GIN index.
ALTER TABLE intel.intel_cve ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', cve_id || ' ' || coalesce(title, '') || ' ' || coalesce(description, ''))
) STORED;
CREATE INDEX intel_cve_search_idx ON intel.intel_cve USING gin (search_tsv);

ALTER TABLE intel.intel_cwe ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', cwe_id || ' ' || name || ' ' || coalesce(description, ''))
) STORED;
CREATE INDEX intel_cwe_search_idx ON intel.intel_cwe USING gin (search_tsv);

ALTER TABLE intel.intel_capec ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', capec_id || ' ' || name || ' ' || coalesce(description, ''))
) STORED;
CREATE INDEX intel_capec_search_idx ON intel.intel_capec USING gin (search_tsv);

ALTER TABLE intel.intel_attack_technique ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', technique_id || ' ' || name || ' ' || coalesce(tactic, ''))
) STORED;
CREATE INDEX intel_attack_technique_search_idx
    ON intel.intel_attack_technique USING gin (search_tsv);

-- Semantic search needs pgvector. Many managed PostgreSQL images do not ship
-- it, so this only runs where the extension can be created; elsewhere search
-- falls back to full text and nothing fails.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
        CREATE EXTENSION IF NOT EXISTS vector;
        CREATE TABLE intel.intel_embedding (
            node_type     text NOT NULL,      -- cve | cwe | capec | attack
            node_id       text NOT NULL,
            model         text NOT NULL,
            content_hash  text NOT NULL,      -- re-embed only when the text changes
            embedding     vector(1024) NOT NULL,
            updated_at    timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (node_type, node_id)
        );
        CREATE INDEX intel_embedding_hnsw_idx
            ON intel.intel_embedding USING hnsw (embedding vector_cosine_ops);
    END IF;
EXCEPTION WHEN insufficient_privilege OR feature_not_supported THEN
    RAISE NOTICE 'pgvector unavailable (%); semantic search disabled', SQLERRM;
END
$$;

-- Embedding calls are logged with the other LLM calls.
ALTER TABLE intel.intel_llm_call DROP CONSTRAINT intel_llm_call_tier_check;
ALTER TABLE intel.intel_llm_call
    ADD CONSTRAINT intel_llm_call_tier_check CHECK (tier IN ('fast', 'default', 'deep', 'embed'));
