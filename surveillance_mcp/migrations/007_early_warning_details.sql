-- Early warning, as built:
-- cve_hints  CVE ids the signals mention before the CVE is published; the
--            lifecycle confirms the issue once one of them is published.
-- bug_class  normalized bug type (e.g. 'rce', 'sqli'), used to cluster
--            signals that name no CVE.
-- platform   where the issue applies, as reported (e.g. 'windows').
-- deep_review the DEEP model's verdict before an issue may go Urgent.
ALTER TABLE intel.intel_issue
    ADD COLUMN cve_hints text[] NOT NULL DEFAULT '{}',
    ADD COLUMN bug_class text,
    ADD COLUMN platform text,
    ADD COLUMN deep_review jsonb;
CREATE INDEX intel_issue_cve_hints_idx ON intel.intel_issue USING gin (cve_hints);
