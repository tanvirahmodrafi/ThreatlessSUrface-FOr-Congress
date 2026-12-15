-- Early warning: the source list, the signals pulled from it, signals clustered
-- into issues, which org assets an issue may touch, and the alerts users see.
-- intel_source, intel_signal and intel_issue are global; exposure and alert
-- rows are org-scoped.

CREATE TABLE intel.intel_source (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name           text NOT NULL UNIQUE,
    kind           text NOT NULL
                   CHECK (kind IN ('rss', 'api', 'mailing_list', 'github', 'social', 'search')),
    url            text,
    -- 1 = vendor / national CERT / GHSA, 2 = researchers and PoC repos, 3 = chatter.
    tier           smallint NOT NULL CHECK (tier BETWEEN 1 AND 3),
    poll_interval  interval NOT NULL DEFAULT interval '15 minutes',
    enabled        boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE intel.intel_signal (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id      bigint NOT NULL REFERENCES intel.intel_source (id),
    url            text NOT NULL,
    fetched_at     timestamptz NOT NULL DEFAULT now(),
    published_at   timestamptz,
    -- Dedupes the same post fetched twice or syndicated under another URL.
    content_hash   text NOT NULL UNIQUE,
    -- Untrusted page text. Stored for audit; never passed to an LLM that can act.
    raw_excerpt    text,
    -- Validated extraction: vendor, product, version hints, bug class,
    -- exploited claim, PoC claim, CVE ids mentioned.
    extracted      jsonb,
    extract_model  text
);
CREATE INDEX intel_signal_source_idx ON intel.intel_signal (source_id);

CREATE TABLE intel.intel_issue (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    vendor             text NOT NULL DEFAULT '',
    product            text NOT NULL,
    title              text NOT NULL,
    summary            text,
    status             text NOT NULL DEFAULT 'watch'
                       CHECK (status IN ('watch', 'advisory', 'urgent', 'confirmed',
                                         'not_affected', 'expired', 'debunked')),
    signal_score       smallint NOT NULL DEFAULT 0 CHECK (signal_score BETWEEN 0 AND 100),
    exploited_in_wild  boolean NOT NULL DEFAULT false,
    first_seen_at      timestamptz NOT NULL DEFAULT now(),
    last_signal_at     timestamptz NOT NULL DEFAULT now(),
    -- Set when the issue is Confirmed. No FK: the CVE may not be synced yet.
    cve_id             text,
    expires_at         timestamptz,
    closed_at          timestamptz,
    closed_reason      text
);
CREATE INDEX intel_issue_status_idx ON intel.intel_issue (status);
CREATE INDEX intel_issue_vendor_product_idx ON intel.intel_issue (vendor, product);
CREATE INDEX intel_issue_cve_idx ON intel.intel_issue (cve_id) WHERE cve_id IS NOT NULL;

CREATE TABLE intel.intel_issue_signal (
    issue_id    bigint NOT NULL REFERENCES intel.intel_issue (id) ON DELETE CASCADE,
    signal_id   bigint NOT NULL REFERENCES intel.intel_signal (id) ON DELETE CASCADE,
    similarity  real,
    PRIMARY KEY (issue_id, signal_id)
);
CREATE INDEX intel_issue_signal_signal_idx ON intel.intel_issue_signal (signal_id);

CREATE TABLE intel.intel_issue_exposure (
    issue_id         bigint NOT NULL REFERENCES intel.intel_issue (id) ON DELETE CASCADE,
    service_id       bigint NOT NULL REFERENCES intel.asset_services (id) ON DELETE CASCADE,
    org_uuid         text NOT NULL CHECK (org_uuid <> ''),
    asset_id         bigint NOT NULL,
    match_basis      text NOT NULL CHECK (match_basis IN ('product', 'technology')),
    internet_facing  boolean,
    created_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (issue_id, service_id)
);
CREATE INDEX intel_issue_exposure_org_idx ON intel.intel_issue_exposure (org_uuid);

CREATE TABLE intel.intel_alert (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_uuid         text NOT NULL CHECK (org_uuid <> ''),
    issue_id         bigint REFERENCES intel.intel_issue (id) ON DELETE CASCADE,
    match_id         bigint REFERENCES intel.intel_match (id) ON DELETE CASCADE,
    level            text NOT NULL CHECK (level IN ('info', 'advisory', 'urgent')),
    status           text NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'acknowledged', 'closed')),
    sent_at          timestamptz,
    -- Id Tango returned for the notification, so a retry never posts twice.
    notification_id  text,
    closed_at        timestamptz,
    closed_reason    text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK ((issue_id IS NULL) <> (match_id IS NULL))
);
CREATE INDEX intel_alert_org_idx ON intel.intel_alert (org_uuid, status);
-- One notification per level change: an issue alerts an org once per level.
CREATE UNIQUE INDEX intel_alert_issue_level_uq
    ON intel.intel_alert (org_uuid, issue_id, level) WHERE issue_id IS NOT NULL;
CREATE UNIQUE INDEX intel_alert_match_uq
    ON intel.intel_alert (org_uuid, match_id) WHERE match_id IS NOT NULL;
