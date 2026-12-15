-- Global intel synced from public feeds: CVE records, affected version ranges,
-- EPSS, CISA KEV, and a per-feed sync bookmark. Shared by every org, so no
-- org_uuid here. Everything lives in the `intel` schema, apart from Tango's tables.

CREATE TABLE intel.intel_cve (
    cve_id        text PRIMARY KEY,
    title         text,
    description   text,
    state         text NOT NULL DEFAULT 'published'
                  CHECK (state IN ('published', 'rejected')),
    published_at  timestamptz,
    modified_at   timestamptz,
    cvss_version  text,
    cvss_score    numeric(3, 1) CHECK (cvss_score BETWEEN 0 AND 10),
    cvss_vector   text,
    severity      text CHECK (severity IN ('none', 'low', 'medium', 'high', 'critical')),
    cna           text,
    -- Hash of the normalized source record: a sync skips rows whose hash is unchanged.
    source_hash   text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intel_cve_modified_at_idx ON intel.intel_cve (modified_at);

-- Many rows per CVE: one per affected product range, from whichever source had it.
CREATE TABLE intel.intel_cve_affected (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cve_id          text NOT NULL REFERENCES intel.intel_cve (cve_id) ON DELETE CASCADE,
    vendor          text NOT NULL,
    product         text NOT NULL,
    cpe_prefix      text,
    -- NULL bound = open on that side. An exact version is start = end, both inclusive.
    version_start   text,
    start_inclusive boolean NOT NULL DEFAULT true,
    version_end     text,
    end_inclusive   boolean NOT NULL DEFAULT false,
    version_scheme  text NOT NULL DEFAULT 'generic'
                    CHECK (version_scheme IN ('semver', 'deb', 'rpm', 'generic')),
    origin          text NOT NULL
                    CHECK (origin IN ('nvd', 'cna', 'vulnrichment', 'osv')),
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intel_cve_affected_vendor_product_idx ON intel.intel_cve_affected (vendor, product);
CREATE INDEX intel_cve_affected_cve_idx ON intel.intel_cve_affected (cve_id);

-- No foreign key to intel_cve on EPSS/KEV: those feeds can name a CVE before the
-- CVE feed has delivered it, and each feed loads on its own schedule.
CREATE TABLE intel.intel_epss (
    cve_id      text PRIMARY KEY,
    score       numeric(6, 5) NOT NULL CHECK (score BETWEEN 0 AND 1),
    percentile  numeric(6, 5) NOT NULL CHECK (percentile BETWEEN 0 AND 1),
    score_date  date NOT NULL
);

CREATE TABLE intel.intel_kev (
    cve_id           text PRIMARY KEY,
    vendor           text,
    product          text,
    date_added       date NOT NULL,
    due_date         date,
    -- KEV reports "Known" or "Unknown"; NULL means the feed did not say.
    ransomware_use   boolean,
    required_action  text
);

CREATE TABLE intel.intel_sync_state (
    source           text PRIMARY KEY,
    -- Feed-specific high-water mark: a timestamp, page index or release tag.
    last_cursor      text,
    last_success_at  timestamptz,
    last_error       text,
    last_error_at    timestamptz,
    updated_at       timestamptz NOT NULL DEFAULT now()
);
