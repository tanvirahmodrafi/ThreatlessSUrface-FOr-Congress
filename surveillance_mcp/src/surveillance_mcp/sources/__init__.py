"""Public feeds. Each module fetches, normalizes and upserts one feed, and
records its high-water mark in intel_sync_state. Sources never call matching."""
