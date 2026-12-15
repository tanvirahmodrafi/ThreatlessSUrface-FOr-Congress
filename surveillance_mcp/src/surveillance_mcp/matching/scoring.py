"""Display priority from KEV, exposure, EPSS and CVSS.

Order from the design doc: KEV listed first, then EPSS percentile, then CVSS;
an internet-facing service ranks above an internal one with the same KEV
status. Weights keep that order lexicographic:
KEV 1000 > internet-facing 200 > EPSS percentile 0-100 > CVSS as a 0-1 tie-break.
"""

from __future__ import annotations


def priority(
    cvss_score: float | None,
    epss_percentile: float | None,
    kev: bool,
    internet_facing: bool | None,
) -> float:
    """A sortable priority; higher is more urgent. Range 0-1301."""
    return round(
        (1000 if kev else 0)
        + (200 if internet_facing else 0)
        + 100 * (epss_percentile or 0)
        + (cvss_score or 0) / 10,
        2,
    )
