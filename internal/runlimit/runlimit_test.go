package runlimit

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestUnlimitedByDefault(t *testing.T) {
	SetMax(0)
	defer SetMax(0)
	for i := 0; i < 100; i++ {
		if _, err := Acquire(context.Background(), ""); err != nil {
			t.Fatalf("Acquire %d: %v", i, err)
		}
	}
	if Max() != 0 {
		t.Fatalf("Max() = %d, want 0", Max())
	}
}

func TestCapsConcurrentRuns(t *testing.T) {
	SetMax(2)
	defer SetMax(0)

	var running, peak int32
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			release, err := Acquire(context.Background(), "")
			if err != nil {
				t.Error(err)
				return
			}
			defer release()
			n := atomic.AddInt32(&running, 1)
			for {
				p := atomic.LoadInt32(&peak)
				if n <= p || atomic.CompareAndSwapInt32(&peak, p, n) {
					break
				}
			}
			time.Sleep(5 * time.Millisecond)
			atomic.AddInt32(&running, -1)
		}()
	}
	wg.Wait()
	if peak > 2 {
		t.Fatalf("peak concurrency %d, want <= 2", peak)
	}
}

func TestContextCancelStopsWaiting(t *testing.T) {
	SetMax(1)
	defer SetMax(0)
	release, _ := Acquire(context.Background(), "")
	defer release()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := Acquire(ctx, ""); err == nil {
		t.Fatal("expected Acquire to fail once its context expired")
	}
}

func TestCancelWithoutWaiterIsNoop(t *testing.T) {
	if Cancel("not-waiting") {
		t.Fatal("Cancel reported a waiter that does not exist")
	}
	if IsWaiting("not-waiting") {
		t.Fatal("IsWaiting reported a waiter that does not exist")
	}
}

func TestReleaseIsIdempotent(t *testing.T) {
	SetMax(1)
	defer SetMax(0)
	release, _ := Acquire(context.Background(), "")
	release()
	release() // must not free a slot it does not hold
	r2, _ := Acquire(context.Background(), "")
	defer r2()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := Acquire(ctx, ""); err == nil {
		t.Fatal("double release freed an extra slot")
	}
}
