package contract

import "context"

// StepType represents the type of workflow step.
type StepType string

const (
	StepBash          StepType = "bash"
	StepFunction      StepType = "function"
	StepParallelSteps StepType = "parallel-steps"
	StepForeach       StepType = "foreach"
	StepRemoteBash    StepType = "remote-bash"
	StepHTTP          StepType = "http"
	StepLLM           StepType = "llm"
	StepAgent         StepType = "agent"
	StepAgentACP      StepType = "agent-acp"
	StepAgentSDK      StepType = "agent-sdk"
)

// StepResult holds the outcome of a step execution.
type StepResult struct {
	Status   string
	Output   string
	ExitCode int
	Exports  map[string]string
	Error    error
}

// StepData provides read access to step configuration.
type StepData interface {
	GetName() string
	GetType() StepType
	GetCommand() string
	GetExports() map[string]string
}

// ExecutionContext provides access to runtime context during step execution.
type ExecutionContext interface {
	Get(key string) (string, bool)
	Set(key string, value string)
	WorkspacePath() string
	Target() string
}

// StepExecutorPlugin defines the interface for step type plugins.
type StepExecutorPlugin interface {
	Name() string
	StepTypes() []StepType
	Execute(ctx context.Context, step StepData, execCtx ExecutionContext) (*StepResult, error)
}
