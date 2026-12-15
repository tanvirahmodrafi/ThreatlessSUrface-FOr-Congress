"""Marker for public functions whose body lands in a later phase.

A stubbed function keeps its real signature and docstring, raises
NotImplementedError when called, and carries ``__stub__ = True`` so the
scheduler can skip jobs that are not built yet. Implementing a function means
deleting its ``@stub`` line; nothing else needs to change.
"""

from __future__ import annotations

import functools
import inspect
from collections.abc import Callable
from typing import Any


def stub[F: Callable[..., Any]](fn: F) -> F:
    message = f"{fn.__module__}.{fn.__qualname__} is not implemented yet"

    if inspect.iscoroutinefunction(fn):

        @functools.wraps(fn)
        async def async_wrapper(*args: Any, **kwargs: Any) -> Any:
            raise NotImplementedError(message)

        wrapper: Any = async_wrapper
    else:

        @functools.wraps(fn)
        def sync_wrapper(*args: Any, **kwargs: Any) -> Any:
            raise NotImplementedError(message)

        wrapper = sync_wrapper

    wrapper.__stub__ = True
    return wrapper  # type: ignore[no-any-return]


def is_stub(fn: Callable[..., Any]) -> bool:
    return bool(getattr(fn, "__stub__", False))
