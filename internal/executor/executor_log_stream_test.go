package executor

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// A flow runs every module on a clone. The clone must stream its step output
// to the flow run's log, or the UI's live log stays empty for the whole scan.
func TestCloneForModuleStreamsLogsToParentRun(t *testing.T) {
	parent := NewExecutor()
	parent.SetDBRunUUID("run-123")

	type line struct{ run, step, output string }
	var got []line
	parent.SetOnLogLine(func(runUUID, step, output string) {
		got = append(got, line{runUUID, step, output})
	})

	clone := parent.cloneForModule()
	clone.emitLogLine("http-probe", "200 https://example.com")

	assert.Equal(t, []line{{"run-123", "http-probe", "200 https://example.com"}}, got)
	// Only log routing is inherited: a clone with the run UUID would register
	// with the run control plane and unregister the flow when its module ends.
	assert.Empty(t, clone.dbRunUUID)
}

// A clone of a clone (a flow nested in a flow) still reaches the outer run.
func TestNestedCloneStreamsLogsToOuterRun(t *testing.T) {
	parent := NewExecutor()
	parent.SetDBRunUUID("run-outer")
	var runs []string
	parent.SetOnLogLine(func(runUUID, _, _ string) { runs = append(runs, runUUID) })

	parent.cloneForModule().cloneForModule().emitLogLine("step", "out")

	assert.Equal(t, []string{"run-outer"}, runs)
}

// Without a run there is nowhere to stream to, so nothing is emitted.
func TestEmitLogLineWithoutRunIsSilent(t *testing.T) {
	e := NewExecutor()
	called := false
	e.SetOnLogLine(func(string, string, string) { called = true })

	e.cloneForModule().emitLogLine("step", "out")

	assert.False(t, called)
}
