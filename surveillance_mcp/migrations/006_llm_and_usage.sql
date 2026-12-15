-- Spending: one row per LLM call (tokens and cost as OpenRouter reports
-- them), and per-day counters that enforce the daily caps on LLM spend and
-- web-search calls.

CREATE TABLE intel.intel_llm_call (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tier               text NOT NULL CHECK (tier IN ('fast', 'default', 'deep')),
    model              text NOT NULL,
    purpose            text NOT NULL,
    prompt_tokens      integer,
    completion_tokens  integer,
    cost_usd           numeric(12, 6),
    ok                 boolean NOT NULL,
    error              text,
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intel_llm_call_created_idx ON intel.intel_llm_call (created_at);

CREATE TABLE intel.intel_usage_counter (
    day     date NOT NULL,
    kind    text NOT NULL,          -- 'search:exa', 'search:tavily', 'llm_usd'
    amount  numeric(14, 6) NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind)
);
