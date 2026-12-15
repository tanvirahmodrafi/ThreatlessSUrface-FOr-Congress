"""The normalized shape every feed parses into before anything is stored."""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Literal

Origin = Literal["nvd", "cna", "vulnrichment", "osv", "ghsa"]
RefKind = Literal["advisory", "patch", "exploit", "poc", "writeup", "other"]


@dataclass
class Affected:
    vendor: str
    product: str
    origin: Origin
    version_start: str | None = None
    start_inclusive: bool = True
    version_end: str | None = None
    end_inclusive: bool = False
    version_scheme: str = "generic"
    cpe_prefix: str | None = None
    platform: str | None = None
    ecosystem: str | None = None


@dataclass
class Cvss:
    version: str
    score: float
    vector: str | None
    severity: str | None


@dataclass
class CveRecord:
    cve_id: str
    # Which source this record came from; decides which fields it may overwrite.
    source: Literal["nvd", "cvelist", "ghsa", "osv"]
    state: Literal["published", "rejected"] = "published"
    title: str | None = None
    description: str | None = None
    published_at: datetime | None = None
    modified_at: datetime | None = None
    cvss: Cvss | None = None
    cna: str | None = None
    affected: list[Affected] = field(default_factory=list)
    # The range origins this record is authoritative for: their old rows for
    # this CVE are replaced by ``affected``. Usually just the source's own.
    replaces_origins: tuple[str, ...] = ()
    references: list[tuple[str, RefKind]] = field(default_factory=list)
    cwes: list[str] = field(default_factory=list)

    def content_hash(self) -> str:
        payload = asdict(self)
        return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()


def norm_name(value: str | None) -> str:
    """Vendor/product as NVD spells them: lower case, spaces to underscores."""
    return "_".join((value or "").strip().lower().split())


def version_scheme(version_type: str | None) -> str:
    return {"semver": "semver", "rpm": "rpm", "deb": "deb", "dpkg": "deb"}.get(
        (version_type or "").lower(), "generic"
    )


REFERENCE_TAG_KIND: list[tuple[str, RefKind]] = [
    ("exploit", "exploit"),
    ("patch", "patch"),
    ("vendor advisory", "advisory"),
    ("third party advisory", "advisory"),
    ("mitigation", "advisory"),
    ("us government resource", "advisory"),
    ("technical description", "writeup"),
    ("press/media coverage", "writeup"),
]


def reference_kind(tags: list[str] | None) -> RefKind:
    """Most useful kind among a reference's tags: exploit beats patch beats advisory."""
    lowered = {t.strip().lower() for t in tags or []}
    for tag, kind in REFERENCE_TAG_KIND:
        if tag in lowered:
            return kind
    return "other"


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    value = value.strip().replace("Z", "+00:00")
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        from datetime import UTC

        parsed = parsed.replace(tzinfo=UTC)
    return parsed
