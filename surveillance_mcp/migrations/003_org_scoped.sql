-- Org-scoped tables: the services running on each Tango asset, and the CVEs
-- matched to them. Every row carries org_uuid, and every query on these tables
-- must filter by it.
--
-- asset_id, workspace and org_uuid are copied from Tango (read from its API or
-- pushed via ingest_services). They are not foreign keys: Tango's tables are
-- outside this schema and the intel DB role cannot read them.

CREATE TABLE intel.asset_services (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    asset_id         bigint NOT NULL,
    workspace        text NOT NULL,
    org_uuid         text NOT NULL CHECK (org_uuid <> ''),
    host             text NOT NULL,
    port             integer NOT NULL CHECK (port BETWEEN 0 AND 65535),
    protocol         text NOT NULL DEFAULT 'tcp' CHECK (protocol IN ('tcp', 'udp')),
    service_name     text,
    -- '' rather than NULL when unknown, so the unique key below stays simple.
    vendor           text NOT NULL DEFAULT '',
    product          text NOT NULL DEFAULT '',
    version          text,
    cpe              text,
    banner           text,
    cpe_origin       text CHECK (cpe_origin IN ('nmap', 'rule', 'llm')),
    -- NULL = not known yet. Feeds match priority and Urgent alerts.
    internet_facing  boolean,
    first_seen_at    timestamptz NOT NULL DEFAULT now(),
    last_seen_at     timestamptz NOT NULL DEFAULT now(),
    -- One port can carry several products (httpx: nginx + PHP + jQuery on 443).
    UNIQUE (org_uuid, asset_id, port, protocol, vendor, product)
);
CREATE INDEX asset_services_org_idx ON intel.asset_services (org_uuid);
CREATE INDEX asset_services_vendor_product_idx ON intel.asset_services (vendor, product);
CREATE INDEX asset_services_product_idx ON intel.asset_services (product);

CREATE TABLE intel.intel_match (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    org_uuid          text NOT NULL CHECK (org_uuid <> ''),
    service_id        bigint NOT NULL REFERENCES intel.asset_services (id) ON DELETE CASCADE,
    cve_id            text NOT NULL REFERENCES intel.intel_cve (cve_id) ON DELETE CASCADE,
    confidence        text NOT NULL CHECK (confidence IN ('certain', 'firm', 'tentative')),
    reason            text,
    priority          numeric(6, 2),
    matched_at        timestamptz NOT NULL DEFAULT now(),
    -- Id of the row this match wrote into Tango's vulnerabilities table.
    vulnerability_id  bigint,
    UNIQUE (service_id, cve_id)
);
CREATE INDEX intel_match_org_idx ON intel.intel_match (org_uuid);
CREATE INDEX intel_match_cve_idx ON intel.intel_match (cve_id);
