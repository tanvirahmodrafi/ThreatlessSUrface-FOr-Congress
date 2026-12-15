"""Shared data shapes passed between modules and across the MCP boundary."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Confidence = Literal["certain", "firm", "tentative"]
IssueStatus = Literal[
    "watch", "advisory", "urgent", "confirmed", "not_affected", "expired", "debunked"
]


class ServiceRecord(BaseModel):
    """One service seen on an asset: an Nmap port or an httpx technology."""

    port: int = Field(ge=0, le=65535)
    protocol: Literal["tcp", "udp"] = "tcp"
    service_name: str | None = None
    vendor: str | None = None
    product: str | None = None
    version: str | None = None
    cpe: str | None = None
    banner: str | None = None


class CveMatch(BaseModel):
    """A CVE that affects a service, and why."""

    cve_id: str
    confidence: Confidence
    reason: str
    cvss_score: float | None = None
    epss_percentile: float | None = None
    kev: bool = False
    priority: float | None = None
