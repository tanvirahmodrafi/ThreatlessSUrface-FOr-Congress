"""Source trust tiers by domain (design doc: tier 1 official, 2 researchers and
exploit sources, 3 news and chatter), and source independence.

Tier 1: the product's own vendor domain, national CERTs, CISA, oss-security,
GitHub security advisories. Tier 2: security research teams and exploit
databases, and GitHub repositories (PoCs). Everything else is tier 3,
including CVE mirror sites, which only syndicate.
"""

from __future__ import annotations

import re
from urllib.parse import urlsplit

TIER1_DOMAINS = {
    "cisa.gov",
    "cert.org",
    "kb.cert.org",
    "ncsc.gov.uk",
    "cert.europa.eu",
    "bsi.bund.de",
    "jpcert.or.jp",
    "cert.ssi.gouv.fr",
    "csa.gov.sg",
    "ncert.gov.ph",
    "cyber.gov.au",
    "cccs.gc.ca",
    "openwall.com",  # oss-security
    "msrc.microsoft.com",
}
TIER2_DOMAINS = {
    "devco.re",
    "watchtowr.com",
    "tenable.com",
    "rapid7.com",
    "horizon3.ai",
    "projectdiscovery.io",
    "greynoise.io",
    "shadowserver.org",
    "sans.edu",
    "exploit-db.com",
    "packetstormsecurity.com",
    "sploitus.com",
    "zend.com",
    "akamai.com",
    "paloaltonetworks.com",
    "trendmicro.com",
    "checkpoint.com",
    "securelist.com",
    "mandiant.com",
    "crowdstrike.com",
    "qualys.com",
    "wiz.io",
    "snyk.io",
    "sonarsource.com",
    "assetnote.io",
    "sekoia.io",
    "huntress.com",
    "arcticwolf.com",
    "bishopfox.com",
    "imperva.com",
    "fortiguard.com",
    "vulncheck.com",
    "censys.com",
    "github.com",
}
# Domains that only mirror CVE records: never more than tier 3.
MIRRORS = {"cve.circl.lu", "skopnix.com", "mallory.ai", "cvefeed.io", "vulners.com"}

_SECOND_LEVEL = {"co", "com", "gov", "ac", "or", "org", "net", "edu"}


def domain_of(url: str) -> str:
    """Registrable domain: 'labs.watchtowr.com' -> 'watchtowr.com',
    'www.ncsc.gov.uk' -> 'ncsc.gov.uk'."""
    host = (urlsplit(url).hostname or "").lower().removeprefix("www.")
    parts = host.split(".")
    if len(parts) >= 3 and parts[-2] in _SECOND_LEVEL and len(parts[-1]) == 2:
        return ".".join(parts[-3:])
    return ".".join(parts[-2:]) if len(parts) >= 2 else host


def _label(domain: str) -> str:
    return domain.split(".")[0]


def tier_for(url: str, product: str | None = None, vendor: str | None = None) -> int:
    domain = domain_of(url)
    host = (urlsplit(url).hostname or "").lower()
    path = urlsplit(url).path.lower()
    if domain in MIRRORS:
        return 3
    if domain == "github.com" and (
        "/security/advisories" in path or path.startswith("/advisories")
    ):
        return 1
    if domain in TIER1_DOMAINS or host in TIER1_DOMAINS:
        return 1
    names = {re.sub(r"[^a-z0-9]", "", (n or "").lower()) for n in (product, vendor)} - {""}
    if names and re.sub(r"[^a-z0-9]", "", _label(domain)) in names:
        return 1  # the vendor's own site, e.g. php.net for PHP
    if domain in TIER2_DOMAINS:
        return 2
    return 3


def is_exploit_source(url: str) -> bool:
    """Pages that are themselves a public exploit or PoC."""
    domain = domain_of(url)
    path = urlsplit(url).path.lower()
    if domain in {"exploit-db.com", "packetstormsecurity.com", "sploitus.com"}:
        return True
    return (
        domain == "github.com"
        and "/security/advisories" not in path
        and ("poc" in path or "exploit" in path or re.search(r"cve-\d{4}-\d+", path) is not None)
    )
