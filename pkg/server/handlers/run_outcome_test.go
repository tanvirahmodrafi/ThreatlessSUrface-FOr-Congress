package handlers

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
)

func setupRunOutcomeDB(t *testing.T) {
	t.Helper()
	base := t.TempDir()
	cfg := &config.Config{
		BaseFolder:     base,
		WorkspacesPath: filepath.Join(base, "workspaces"),
		Database:       config.DatabaseConfig{DBEngine: "sqlite", DBPath: filepath.Join(base, "index.sqlite")},
	}
	_, err := database.Connect(cfg)
	require.NoError(t, err)
	require.NoError(t, database.Migrate(context.Background()))
	t.Cleanup(func() {
		_ = database.Close()
		database.SetDB(nil)
	})
}

func newRunningRun(t *testing.T, uuid string) {
	t.Helper()
	require.NoError(t, database.CreateRun(context.Background(), &database.Run{
		RunUUID: uuid, WorkflowName: "url", WorkflowKind: "flow", Target: "example.com", Status: "running",
	}))
}

func runStatus(t *testing.T, uuid string) (string, string) {
	t.Helper()
	run, err := database.GetRunByID(context.Background(), uuid, false, false)
	require.NoError(t, err)
	return run.Status, run.ErrorMessage
}

func TestRecordRunOutcome(t *testing.T) {
	setupRunOutcomeDB(t)
	ctx := context.Background()

	t.Run("success completes the run", func(t *testing.T) {
		newRunningRun(t, "run-ok")
		recordRunOutcome(ctx, "run-ok", nil)
		status, _ := runStatus(t, "run-ok")
		require.Equal(t, "completed", status)
	})

	t.Run("an error fails the run", func(t *testing.T) {
		newRunningRun(t, "run-err")
		recordRunOutcome(ctx, "run-err", errors.New("nuclei exited 2"))
		status, msg := runStatus(t, "run-err")
		require.Equal(t, "failed", status)
		require.Equal(t, "nuclei exited 2", msg)
	})

	t.Run("a cancelled run is cancelled, not failed, even on a cancelled context", func(t *testing.T) {
		newRunningRun(t, "run-cancel")
		runCtx, cancel := context.WithCancel(ctx)
		cancel()
		recordRunOutcome(runCtx, "run-cancel", fmt.Errorf("execute flow: %w", context.Canceled))
		status, _ := runStatus(t, "run-cancel")
		require.Equal(t, "cancelled", status)
	})

	t.Run("CancelRun's own record is kept", func(t *testing.T) {
		newRunningRun(t, "run-user-cancel")
		require.NoError(t, database.UpdateRunStatus(ctx, "run-user-cancel", "cancelled", "Cancelled by user"))
		recordRunOutcome(ctx, "run-user-cancel", context.Canceled)
		status, msg := runStatus(t, "run-user-cancel")
		require.Equal(t, "cancelled", status)
		require.Equal(t, "Cancelled by user", msg)
	})
}
