-- What the real feed formats need beyond 001.
--
-- 1. Several sources write the same CVE (NVD, CVE List, GitHub), so "skip if
--    unchanged" needs one hash per (CVE, source), not one per CVE.
CREATE TABLE intel.intel_cve_source (
    cve_id       text NOT NULL REFERENCES intel.intel_cve (cve_id) ON DELETE CASCADE,
    origin       text NOT NULL,
    source_hash  text NOT NULL,
    modified_at  timestamptz,
    synced_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (cve_id, origin)
);
ALTER TABLE intel.intel_cve DROP COLUMN source_hash;

-- 2. NVD often ANDs a vulnerable product with a platform it only affects there
--    (CVE-2024-4577: PHP, only on Windows). platform holds that condition as
--    'vendor:product' pairs joined by '|'; NULL = no condition.
--    ecosystem is set for package ranges (npm, Packagist, Maven, ...) from
--    OSV and GitHub, where product is the package name.
ALTER TABLE intel.intel_cve_affected
    ADD COLUMN platform text,
    ADD COLUMN ecosystem text;

-- 3. GitHub advisories are a range origin of their own.
ALTER TABLE intel.intel_cve_affected
    DROP CONSTRAINT intel_cve_affected_origin_check,
    ADD CONSTRAINT intel_cve_affected_origin_check
        CHECK (origin IN ('nvd', 'cna', 'vulnrichment', 'osv', 'ghsa'));

CREATE INDEX intel_cve_affected_ecosystem_product_idx
    ON intel.intel_cve_affected (ecosystem, product) WHERE ecosystem IS NOT NULL;

-- Matching looks services up by product alone too (vendor names differ by source).
CREATE INDEX intel_cve_affected_product_idx ON intel.intel_cve_affected (product);
