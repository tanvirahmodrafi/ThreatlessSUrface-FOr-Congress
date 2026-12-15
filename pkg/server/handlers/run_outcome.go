package handlers

import (
	"context"
	"errors"

	"github.com/ThreatlessHQ/tango/v5/internal/database"
)

// recordRunOutcome stores how a server-side run ended.
//
// A run stopped by cancellation is "cancelled", never "failed". CancelRun
// records the cancellation itself, and since cancelling kills a step's whole
// process tree the run returns at once, so a "failed: context canceled" written
// here would race that record and usually win.
func recordRunOutcome(ctx context.Context, runUUID string, execErr error) {
	if runUUID == "" {
		return
	}
	// The run's own context is often the one that was cancelled; the write
	// must still happen.
	ctx = context.WithoutCancel(ctx)
	switch {
	case execErr == nil:
		_ = database.UpdateRunStatus(ctx, runUUID, "completed", "")
	case errors.Is(execErr, context.Canceled):
		// Keep the reason CancelRun recorded if it got there first.
		if run, err := database.GetRunByID(ctx, runUUID, false, false); err == nil && run.Status == "cancelled" {
			return
		}
		_ = database.UpdateRunStatus(ctx, runUUID, "cancelled", "Cancelled")
	default:
		_ = database.UpdateRunStatus(ctx, runUUID, "failed", execErr.Error())
	}
}
