package executor

import (
	"context"
	"testing"

	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/pkg/contract"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type mockContractPlugin struct{}

func (m *mockContractPlugin) Name() string                   { return "mock" }
func (m *mockContractPlugin) StepTypes() []contract.StepType { return []contract.StepType{"mock-step"} }
func (m *mockContractPlugin) Execute(_ context.Context, step contract.StepData, execCtx contract.ExecutionContext) (*contract.StepResult, error) {
	target := execCtx.Target()
	return &contract.StepResult{
		Status:  "done",
		Output:  "processed " + step.GetName() + " for " + target,
		Exports: map[string]string{"result": "ok"},
	}, nil
}

func TestStepDataAdapter(t *testing.T) {
	step := &core.Step{
		Name:    "test-step",
		Type:    "bash",
		Command: "echo hello",
		Exports: map[string]string{"out": "{{output}}"},
	}
	adapter := &stepDataAdapter{s: step}

	assert.Equal(t, "test-step", adapter.GetName())
	assert.Equal(t, contract.StepType("bash"), adapter.GetType())
	assert.Equal(t, "echo hello", adapter.GetCommand())
	assert.Equal(t, map[string]string{"out": "{{output}}"}, adapter.GetExports())
}

func TestExecCtxAdapter(t *testing.T) {
	ctx := core.NewExecutionContext("test-wf", core.KindModule, "run-1", "example.com")
	ctx.SetVariable("Target", "example.com")
	ctx.SetVariable("Output", "/tmp/out")

	adapter := &execCtxAdapter{ctx: ctx}

	target := adapter.Target()
	assert.Equal(t, "example.com", target)

	workspace := adapter.WorkspacePath()
	assert.Equal(t, "/tmp/out", workspace)

	v, ok := adapter.Get("Target")
	assert.True(t, ok)
	assert.Equal(t, "example.com", v)

	_, ok = adapter.Get("nonexistent")
	assert.False(t, ok)

	// Non-string variable should return ("", false)
	ctx.SetVariable("IntVar", 42)
	_, ok = adapter.Get("IntVar")
	assert.False(t, ok)

	adapter.Set("NewVar", "new_value")
	v, ok = adapter.Get("NewVar")
	assert.True(t, ok)
	assert.Equal(t, "new_value", v)
}

func TestContractPluginAdapter(t *testing.T) {
	plugin := &mockContractPlugin{}
	adapter := NewContractPluginAdapter(plugin)

	assert.Equal(t, "mock", adapter.Name())
	assert.Equal(t, []core.StepType{"mock-step"}, adapter.StepTypes())

	step := &core.Step{Name: "test"}
	execCtx := core.NewExecutionContext("test-wf", core.KindModule, "run-1", "example.com")
	execCtx.SetVariable("Target", "example.com")

	result, err := adapter.Execute(context.Background(), step, execCtx)
	require.NoError(t, err)
	assert.Equal(t, core.StepStatus("done"), result.Status)
	assert.Equal(t, "processed test for example.com", result.Output)
	assert.Equal(t, "ok", result.Exports["result"])
	assert.Equal(t, "test", result.StepName)
}
