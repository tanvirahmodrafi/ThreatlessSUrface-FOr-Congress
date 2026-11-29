package executor

import (
	"context"

	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/ThreatlessHQ/tango/v5/pkg/contract"
)

// stepDataAdapter wraps *core.Step to implement contract.StepData.
type stepDataAdapter struct{ s *core.Step }

func (a *stepDataAdapter) GetName() string            { return a.s.Name }
func (a *stepDataAdapter) GetType() contract.StepType { return contract.StepType(a.s.Type) }
func (a *stepDataAdapter) GetCommand() string         { return a.s.Command }
func (a *stepDataAdapter) GetExports() map[string]string {
	if a.s.Exports == nil {
		return nil
	}
	out := make(map[string]string, len(a.s.Exports))
	for k, v := range a.s.Exports {
		out[k] = v
	}
	return out
}

// execCtxAdapter wraps *core.ExecutionContext to implement contract.ExecutionContext.
type execCtxAdapter struct{ ctx *core.ExecutionContext }

func (a *execCtxAdapter) Get(key string) (string, bool) {
	v, ok := a.ctx.GetVariable(key)
	if !ok {
		return "", false
	}
	s, ok := v.(string)
	if !ok {
		return "", false
	}
	return s, true
}

func (a *execCtxAdapter) Set(key string, value string) { a.ctx.SetVariable(key, value) }

func (a *execCtxAdapter) WorkspacePath() string {
	v, _ := a.Get("Output")
	return v
}

func (a *execCtxAdapter) Target() string {
	v, _ := a.Get("Target")
	return v
}

// ContractPluginAdapter wraps a contract.StepExecutorPlugin so it can be
// used inside the internal PluginRegistry which expects the internal interface.
type ContractPluginAdapter struct {
	plugin contract.StepExecutorPlugin
}

// NewContractPluginAdapter creates an adapter from a contract plugin to an internal plugin.
func NewContractPluginAdapter(p contract.StepExecutorPlugin) *ContractPluginAdapter {
	return &ContractPluginAdapter{plugin: p}
}

func (a *ContractPluginAdapter) Name() string { return a.plugin.Name() }

func (a *ContractPluginAdapter) StepTypes() []core.StepType {
	ct := a.plugin.StepTypes()
	out := make([]core.StepType, len(ct))
	for i, t := range ct {
		out[i] = core.StepType(t)
	}
	return out
}

func (a *ContractPluginAdapter) Execute(ctx context.Context, step *core.Step, execCtx *core.ExecutionContext) (*core.StepResult, error) {
	result, err := a.plugin.Execute(ctx, &stepDataAdapter{s: step}, &execCtxAdapter{ctx: execCtx})
	if err != nil {
		return nil, err
	}
	var exports map[string]interface{}
	if result.Exports != nil {
		exports = make(map[string]interface{}, len(result.Exports))
		for k, v := range result.Exports {
			exports[k] = v
		}
	}
	return &core.StepResult{
		StepName: step.Name,
		Status:   core.StepStatus(result.Status),
		Output:   result.Output,
		Exports:  exports,
		Error:    result.Error,
	}, nil
}
