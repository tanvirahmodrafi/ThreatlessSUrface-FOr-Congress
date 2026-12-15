-- Knowledge graph: MITRE CWE, CAPEC and ATT&CK nodes, typed edges between any
-- two nodes, and CVE references (advisories, patches, exploits). Global.

CREATE TABLE intel.intel_cwe (
    cwe_id       text PRIMARY KEY,          -- 'CWE-79'
    name         text NOT NULL,
    description  text
);

CREATE TABLE intel.intel_capec (
    capec_id     text PRIMARY KEY,          -- 'CAPEC-63'
    name         text NOT NULL,
    description  text,
    likelihood   text,
    severity     text
);

CREATE TABLE intel.intel_attack_technique (
    technique_id text PRIMARY KEY,          -- 'T1190', 'T1059.004'
    name         text NOT NULL,
    tactic       text
);

-- Edges: CVE->CWE, CWE->CAPEC, CAPEC->ATT&CK, CVE->reference, issue->CVE, ...
-- Node ids are text so one table holds every node type; *_type names the table.
CREATE TABLE intel.intel_edge (
    from_type   text NOT NULL,
    from_id     text NOT NULL,
    rel         text NOT NULL,
    to_type     text NOT NULL,
    to_id       text NOT NULL,
    origin      text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (from_type, from_id, rel, to_type, to_id)
);
-- The primary key serves outbound walks; this serves inbound ones.
CREATE INDEX intel_edge_to_idx ON intel.intel_edge (to_type, to_id);

CREATE TABLE intel.intel_reference (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cve_id      text NOT NULL REFERENCES intel.intel_cve (cve_id) ON DELETE CASCADE,
    url         text NOT NULL,
    kind        text NOT NULL DEFAULT 'other'
                CHECK (kind IN ('advisory', 'patch', 'exploit', 'poc', 'writeup', 'other')),
    source      text,                       -- nvd, cna, github, ...
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (cve_id, url)
);
