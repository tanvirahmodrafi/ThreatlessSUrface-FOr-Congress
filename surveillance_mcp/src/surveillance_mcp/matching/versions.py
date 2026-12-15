"""Version parsing and range checks, tolerant of distro builds.

Scanners report versions like ``8.1.2-1ubuntu2.14``, ``8.9p1`` or ``1.1.1k``.
``upstream`` keeps the upstream part (``8.1.2``) and says whether the string
looks like a distro build, which may carry a backported fix. Comparison uses
``packaging`` when every operand is a PEP 440 version, and otherwise a
tolerant segment comparison where pre-release tags (alpha, beta, rc, ...) sort
before the release and other letters (``p1``, ``k``) sort after it.
"""

from __future__ import annotations

import re
from functools import total_ordering

from packaging.version import InvalidVersion, Version

_UPSTREAM = re.compile(
    r"^v?(\d+(?:\.\d+)*(?:[a-z]\d*)?(?:p\d+)?(?:[-.]?(?:alpha|beta|rc|pre|dev)\.?\d*)?)",
    re.IGNORECASE,
)
_DISTRO = re.compile(
    r"ubuntu|debian|\bdeb\d|[+~]deb|\.el\d|\bel\d|centos|rhel|redhat|\.fc\d|amzn|"
    r"suse|alpine|\.module\+|bpo\d|\+dfsg",
    re.IGNORECASE,
)
_PRE = {"dev": -4, "alpha": -3, "a": -3, "beta": -2, "b": -2, "pre": -1, "rc": -1}
_SEGMENT = re.compile(r"\d+|[a-z]+", re.IGNORECASE)


def upstream(version: str | None, banner: str | None = None) -> tuple[str | None, bool]:
    """(upstream version or None, looks like a distro build)."""
    text = (version or "").strip()
    m = _UPSTREAM.match(text)
    distro = bool(_DISTRO.search(text) or (banner and _DISTRO.search(banner)))
    return (m.group(1) if m else None), distro


def has_distro_marker(version_or_banner: str) -> bool:
    return bool(_DISTRO.search(version_or_banner or ""))


@total_ordering
class _Tolerant:
    def __init__(self, text: str) -> None:
        key: list[tuple[int, int | str]] = []
        for seg in _SEGMENT.findall(text.lower()):
            if seg.isdigit():
                key.append((2, int(seg)))
            elif seg in _PRE:
                key.append((0, _PRE[seg]))
            else:
                key.append((3, seg))
        # 8.1 == 8.1.0: drop trailing zero segments.
        while key and key[-1] == (2, 0):
            key.pop()
        self.key = key

    def _cmp(self, other: _Tolerant) -> int:
        a, b = self.key, other.key
        for x, y in zip(a, b, strict=False):
            if x != y:
                return -1 if x < y else 1
        if len(a) == len(b):
            return 0
        # The longer one decides by its next segment: a number or post-release
        # letter makes it newer (1.1.1k > 1.1.1); a pre-release makes it older.
        nxt = (a if len(a) > len(b) else b)[min(len(a), len(b))]
        newer = nxt[0] != 0
        longer_is_a = len(a) > len(b)
        return (1 if newer else -1) * (1 if longer_is_a else -1)

    def __eq__(self, other: object) -> bool:
        return isinstance(other, _Tolerant) and self._cmp(other) == 0

    def __lt__(self, other: _Tolerant) -> bool:
        return self._cmp(other) < 0


def _keys(*versions: str):
    try:
        return [Version(v) for v in versions]
    except InvalidVersion:
        return [_Tolerant(v) for v in versions]


def compare(a: str, b: str) -> int:
    ka, kb = _keys(a, b)
    return (ka > kb) - (ka < kb)


def in_range(
    version: str,
    start: str | None,
    start_inclusive: bool,
    end: str | None,
    end_inclusive: bool,
) -> bool:
    """True when ``version`` lies inside the range. A None bound is open."""
    if start is not None:
        c = compare(version, start)
        if c < 0 or (c == 0 and not start_inclusive):
            return False
    if end is not None:
        c = compare(version, end)
        if c > 0 or (c == 0 and not end_inclusive):
            return False
    return True
