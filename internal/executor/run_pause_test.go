package executor

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func registerPausableRun(t *testing.T, runUUID string) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	GetRunControlPlane().RegisterWithContext(runUUID, ctx, cancel)
	t.Cleanup(func() {
		cancel()
		GetRunControlPlane().Unregister(runUUID)
	})
}

func fastPausePoll(t *testing.T) {
	t.Helper()
	old := pausePollInterval
	pausePollInterval = 10 * time.Millisecond
	t.Cleanup(func() { pausePollInterval = old })
}

// A paused flow must start no new step, in any module, until it is resumed.
func TestPausedRunHoldsModuleStepsUntilResume(t *testing.T) {
	fastPausePoll(t)
	registerPausableRun(t, "run-pause")
	parent := NewExecutor()
	parent.SetDBRunUUID("run-pause")
	clone := parent.cloneForModule()

	require.NoError(t, GetRunControlPlane().Pause("run-pause"))
	released := make(chan error, 1)
	go func() { released <- clone.waitWhilePaused(context.Background()) }()

	select {
	case <-released:
		t.Fatal("a module step started while the run was paused")
	case <-time.After(150 * time.Millisecond):
	}

	require.NoError(t, GetRunControlPlane().Resume("run-pause", nil))
	select {
	case err := <-released:
		assert.NoError(t, err)
	case <-time.After(2 * time.Second):
		t.Fatal("the step did not start after resume")
	}
}

func TestCancelReleasesAPausedRun(t *testing.T) {
	fastPausePoll(t)
	registerPausableRun(t, "run-pause-cancel")
	e := NewExecutor()
	e.SetDBRunUUID("run-pause-cancel")
	require.NoError(t, GetRunControlPlane().Pause("run-pause-cancel"))

	ctx, cancel := context.WithCancel(context.Background())
	released := make(chan error, 1)
	go func() { released <- e.waitWhilePaused(ctx) }()
	cancel()

	select {
	case err := <-released:
		assert.ErrorIs(t, err, context.Canceled)
	case <-time.After(2 * time.Second):
		t.Fatal("cancel did not release the paused run")
	}
}

// Before the fix the second Resume blocked forever holding the control plane
// lock, and the second Pause closed an already closed channel and panicked.
func TestRepeatedPauseResumeNeitherBlocksNorPanics(t *testing.T) {
	registerPausableRun(t, "run-pause-repeat")
	cp := GetRunControlPlane()

	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := 0; i < 3; i++ {
			require.NoError(t, cp.Pause("run-pause-repeat"))
			require.NoError(t, cp.Resume("run-pause-repeat", nil))
		}
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("pause/resume blocked: the control plane lock is held")
	}
	assert.False(t, cp.IsRunPaused("run-pause-repeat"))
}

func TestRunWithoutUUIDNeverWaits(t *testing.T) {
	assert.NoError(t, NewExecutor().waitWhilePaused(context.Background()))
}
