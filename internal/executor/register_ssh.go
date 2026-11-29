//go:build !tango_no_ssh

package executor

import (
	"github.com/ThreatlessHQ/tango/v5/internal/functions"
	"github.com/ThreatlessHQ/tango/v5/internal/template"
)

func init() {
	RegisterExecutorInit(func(d *StepDispatcher, engine template.TemplateEngine, _ *functions.Registry) {
		d.registry.Register(NewRemoteBashExecutor(engine))
	})
}
