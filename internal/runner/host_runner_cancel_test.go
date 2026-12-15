package runner

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// A step that moves its tool into a process group of its own, as GNU
// `timeout` does, must still be stopped when the run is cancelled. Before the
// fix only the shell's group was killed and the tool ran on, orphaned.
func TestHostRunnerCancelKillsProcessesInTheirOwnGroup(t *testing.T) {
	if _, err := exec.LookPath("perl"); err != nil {
		t.Skip("perl is needed to start a process in its own group")
	}
	pidFile := filepath.Join(t.TempDir(), "escaped.pid")
	// The child leaves the shell's process group, records its pid, then sleeps.
	// The trailing `; true` keeps sh from exec'ing perl in its own place, so
	// perl is a child of the shell, as a tool under `timeout` is in a real step.
	command := fmt.Sprintf(
		`perl -e 'setpgrp(0,0); open(my $f, ">", %q) or die; print $f $$; close $f; exec "sleep", "300"'; true`,
		pidFile,
	)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		_, _ = NewHostRunner("").Execute(ctx, command)
		close(done)
	}()

	pid := waitForPID(t, pidFile)
	cancel()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("Execute did not return after cancel")
	}

	require.Eventually(t, func() bool { return !alive(pid) }, 5*time.Second, 50*time.Millisecond,
		"process %d in its own group survived the cancel", pid)
}

func TestDescendantPIDsFindsGrandchildren(t *testing.T) {
	// `; true` stops each shell from exec'ing its last command in its own place.
	cmd := exec.Command("sh", "-c", "sh -c 'sleep 300; true' & wait")
	require.NoError(t, cmd.Start())
	t.Cleanup(func() {
		killProcesses(descendantPIDs(cmd.Process.Pid))
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
	})

	require.Eventually(t, func() bool { return len(descendantPIDs(cmd.Process.Pid)) >= 2 },
		5*time.Second, 50*time.Millisecond, "expected the inner shell and sleep below the outer shell")
}

func waitForPID(t *testing.T, path string) int {
	t.Helper()
	var pid int
	require.Eventually(t, func() bool {
		b, err := os.ReadFile(path)
		if err != nil {
			return false
		}
		pid, err = strconv.Atoi(strings.TrimSpace(string(b)))
		return err == nil && pid > 0
	}, 10*time.Second, 50*time.Millisecond, "the test process never started")
	return pid
}

// alive reports whether pid still runs. A zombie (killed, not yet reaped by
// init) counts as gone.
func alive(pid int) bool {
	if syscall.Kill(pid, 0) != nil {
		return false
	}
	out, err := exec.Command("ps", "-o", "stat=", "-p", strconv.Itoa(pid)).Output()
	return err == nil && !strings.HasPrefix(strings.TrimSpace(string(out)), "Z")
}
