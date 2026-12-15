package runner

import (
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
)

// descendantPIDs returns every process below root, children before
// grandchildren. It is a snapshot: call it before killing root, since killing
// a parent re-parents its children to init and they can no longer be found.
func descendantPIDs(root int) []int {
	children := map[int][]int{}
	for pid, ppid := range parentsByPID() {
		children[ppid] = append(children[ppid], pid)
	}
	var out []int
	queue := []int{root}
	seen := map[int]bool{root: true}
	for len(queue) > 0 {
		pid := queue[0]
		queue = queue[1:]
		for _, child := range children[pid] {
			if seen[child] {
				continue
			}
			seen[child] = true
			out = append(out, child)
			queue = append(queue, child)
		}
	}
	return out
}

// killProcesses SIGKILLs each pid and, when it leads a process group of its
// own (as `timeout` does), that whole group.
func killProcesses(pids []int) {
	for _, pid := range pids {
		_ = syscall.Kill(-pid, syscall.SIGKILL)
		_ = syscall.Kill(pid, syscall.SIGKILL)
	}
}

// parentsByPID maps every running process to its parent: from /proc on Linux,
// else from ps (macOS and the BSDs). An empty map leaves only the group kill.
func parentsByPID() map[int]int {
	if parents := procParents(); len(parents) > 0 {
		return parents
	}
	return psParents()
}

func procParents() map[int]int {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil
	}
	parents := map[int]int{}
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		stat, err := os.ReadFile("/proc/" + e.Name() + "/stat")
		if err != nil {
			continue
		}
		// "pid (comm) state ppid ...": comm may hold spaces or parentheses,
		// so read the fields after its last closing parenthesis.
		s := string(stat)
		i := strings.LastIndexByte(s, ')')
		if i < 0 {
			continue
		}
		fields := strings.Fields(s[i+1:])
		if len(fields) < 2 {
			continue
		}
		if ppid, err := strconv.Atoi(fields[1]); err == nil {
			parents[pid] = ppid
		}
	}
	return parents
}

func psParents() map[int]int {
	out, err := exec.Command("ps", "-A", "-o", "pid=", "-o", "ppid=").Output()
	if err != nil {
		return nil
	}
	parents := map[int]int{}
	for _, line := range strings.Split(string(out), "\n") {
		fields := strings.Fields(line)
		if len(fields) != 2 {
			continue
		}
		pid, err1 := strconv.Atoi(fields[0])
		ppid, err2 := strconv.Atoi(fields[1])
		if err1 == nil && err2 == nil {
			parents[pid] = ppid
		}
	}
	return parents
}
