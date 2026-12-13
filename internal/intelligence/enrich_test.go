package intelligence

import (
	"fmt"
	"testing"
	"time"
)

func TestNVDBatches(t *testing.T) {
	ids := make([]string, 201)
	for i := range ids {
		ids[i] = fmt.Sprintf("CVE-2099-%04d", i+1000)
	}
	batches := nvdBatches(ids)
	if len(batches) != 3 || len(batches[0]) != 100 || len(batches[1]) != 100 || len(batches[2]) != 1 {
		t.Fatalf("unexpected batch lengths: %d %d %d", len(batches[0]), len(batches[1]), len(batches[2]))
	}
	if len(nvdBatches(nil)) != 0 {
		t.Fatal("empty IDs created a request batch")
	}
}

func TestMissingNVDOffsets(t *testing.T) {
	want := []time.Duration{time.Hour, 6 * time.Hour, 24 * time.Hour, 48 * time.Hour, 72 * time.Hour, 96 * time.Hour, 120 * time.Hour, 144 * time.Hour, 168 * time.Hour, 0}
	for attempt, expected := range want {
		if got := missingOffset(attempt); got != expected {
			t.Errorf("attempt %d: got %s, want %s", attempt, got, expected)
		}
	}
}
