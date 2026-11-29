// Package runlimit caps how many workflow runs the API server executes at once.
//
// The server starts runs from several places (the runs API, schedules, webhooks,
// event triggers), each in its own goroutine. Without a shared cap, one busy
// instance can launch an unbounded number of scans and starve every other
// container on the same host. A limit of 0 (the default) disables the cap, so
// behaviour is unchanged unless server.max_concurrent_runs is set.
//
// The CLI never uses this package: `tango run` keeps its own -c concurrency.
package runlimit

import (
	"context"
	"errors"
	"sync"

	"github.com/ThreatlessHQ/tango/v5/internal/database"
)

// ErrCancelled is returned by Acquire when the run was cancelled while it was
// waiting for a slot.
var ErrCancelled = errors.New("run cancelled while waiting for a run slot")

var (
	mu      sync.Mutex
	slots   chan struct{}                // nil means unlimited
	waiting = map[string]chan struct{}{} // run UUID -> cancel signal
)

// SetMax sets the maximum number of concurrent runs. n <= 0 removes the cap.
// It is meant to be called once at server start-up, before any run begins.
func SetMax(n int) {
	mu.Lock()
	defer mu.Unlock()
	if n <= 0 {
		slots = nil
		return
	}
	slots = make(chan struct{}, n)
}

// Max returns the configured cap, or 0 when runs are unlimited.
func Max() int {
	mu.Lock()
	defer mu.Unlock()
	return cap(slots)
}

// Acquire blocks until a run slot is free and returns a func that frees it.
//
// When the run has to wait and runUUID is set, its database status is set to
// "pending" for the wait and back to "running" once a slot is granted, so the
// UI shows queued runs as queued. If Cancel(runUUID) is called during the wait,
// Acquire returns ErrCancelled and the caller must not execute the run.
func Acquire(ctx context.Context, runUUID string) (release func(), err error) {
	mu.Lock()
	s := slots
	mu.Unlock()
	if s == nil {
		return func() {}, nil
	}

	select {
	case s <- struct{}{}:
		return releaser(s), nil
	default:
	}

	cancelled := make(chan struct{})
	if runUUID != "" {
		mu.Lock()
		waiting[runUUID] = cancelled
		mu.Unlock()
		defer func() {
			mu.Lock()
			delete(waiting, runUUID)
			mu.Unlock()
		}()
		_ = database.UpdateRunStatus(ctx, runUUID, "pending", "")
	}

	select {
	case s <- struct{}{}:
	case <-cancelled:
		return nil, ErrCancelled
	case <-ctx.Done():
		return nil, ctx.Err()
	}

	if runUUID != "" {
		_ = database.UpdateRunStatus(ctx, runUUID, "running", "")
	}
	return releaser(s), nil
}

// IsWaiting reports whether the run is queued for a slot. A waiting run is
// already owned by a goroutine, so it must not be started a second time.
func IsWaiting(runUUID string) bool {
	mu.Lock()
	defer mu.Unlock()
	_, ok := waiting[runUUID]
	return ok
}

// Cancel wakes a run that is waiting for a slot so it gives up instead of
// executing. It reports whether the run was waiting.
func Cancel(runUUID string) bool {
	mu.Lock()
	defer mu.Unlock()
	ch, ok := waiting[runUUID]
	if ok {
		close(ch)
		delete(waiting, runUUID)
	}
	return ok
}

func releaser(s chan struct{}) func() {
	var once sync.Once
	return func() { once.Do(func() { <-s }) }
}
