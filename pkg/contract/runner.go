package contract

import "context"

// CommandResult holds the output of a command execution.
type CommandResult struct {
	Output   string
	ExitCode int
	Error    error
}

// PIDCallback is called when a process starts or ends.
type PIDCallback func(pid int)

// RunnerType represents the type of runner.
type RunnerType string

const (
	RunnerHost   RunnerType = "host"
	RunnerDocker RunnerType = "docker"
	RunnerSSH    RunnerType = "ssh"
)

// Runner executes commands in different environments (host, Docker, SSH).
type Runner interface {
	Execute(ctx context.Context, command string) (*CommandResult, error)
	Setup(ctx context.Context) error
	Cleanup(ctx context.Context) error
	Type() RunnerType
	IsRemote() bool
	CopyFromRemote(ctx context.Context, remotePath, localPath string) error
	SetPIDCallbacks(onStart, onEnd PIDCallback)
}
