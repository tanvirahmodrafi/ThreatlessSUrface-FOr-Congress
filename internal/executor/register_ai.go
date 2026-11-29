//go:build !tango_no_ai

package executor

import (
	"github.com/ThreatlessHQ/tango/v5/internal/functions"
	"github.com/ThreatlessHQ/tango/v5/internal/template"
)

func init() {
	RegisterExecutorInit(func(d *StepDispatcher, engine template.TemplateEngine, registry *functions.Registry) {
		d.llmExecutor = NewLLMExecutor(engine)
		d.agentExecutor = NewAgentExecutor(engine, registry)
		d.registry.Register(d.llmExecutor)
		d.registry.Register(d.agentExecutor)
		d.registry.Register(NewACPExecutor(engine))
		d.registry.Register(NewSDKExecutor(engine))
	})
}
