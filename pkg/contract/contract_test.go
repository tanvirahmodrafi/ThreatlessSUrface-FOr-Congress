package contract

import (
	"testing"
)

func TestStepTypeConstants(t *testing.T) {
	tests := []struct {
		name     string
		got      StepType
		expected string
	}{
		{"StepBash", StepBash, "bash"},
		{"StepFunction", StepFunction, "function"},
		{"StepParallelSteps", StepParallelSteps, "parallel-steps"},
		{"StepForeach", StepForeach, "foreach"},
		{"StepRemoteBash", StepRemoteBash, "remote-bash"},
		{"StepHTTP", StepHTTP, "http"},
		{"StepLLM", StepLLM, "llm"},
		{"StepAgent", StepAgent, "agent"},
		{"StepAgentACP", StepAgentACP, "agent-acp"},
		{"StepAgentSDK", StepAgentSDK, "agent-sdk"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if string(tt.got) != tt.expected {
				t.Errorf("%s = %q, want %q", tt.name, tt.got, tt.expected)
			}
		})
	}
}

func TestStepTypeCount(t *testing.T) {
	all := []StepType{
		StepBash, StepFunction, StepParallelSteps, StepForeach,
		StepRemoteBash, StepHTTP, StepLLM, StepAgent,
		StepAgentACP, StepAgentSDK,
	}
	if len(all) != 10 {
		t.Errorf("expected 10 step types, got %d", len(all))
	}
}

func TestRunnerTypeConstants(t *testing.T) {
	tests := []struct {
		name     string
		got      RunnerType
		expected string
	}{
		{"RunnerHost", RunnerHost, "host"},
		{"RunnerDocker", RunnerDocker, "docker"},
		{"RunnerSSH", RunnerSSH, "ssh"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if string(tt.got) != tt.expected {
				t.Errorf("%s = %q, want %q", tt.name, tt.got, tt.expected)
			}
		})
	}
}

func TestProviderTypeConstants(t *testing.T) {
	tests := []struct {
		name     string
		got      ProviderType
		expected string
	}{
		{"ProviderAWS", ProviderAWS, "aws"},
		{"ProviderGCP", ProviderGCP, "gcp"},
		{"ProviderDigitalOcean", ProviderDigitalOcean, "digitalocean"},
		{"ProviderLinode", ProviderLinode, "linode"},
		{"ProviderAzure", ProviderAzure, "azure"},
		{"ProviderHetzner", ProviderHetzner, "hetzner"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if string(tt.got) != tt.expected {
				t.Errorf("%s = %q, want %q", tt.name, tt.got, tt.expected)
			}
		})
	}
}

func TestNotificationTypeConstants(t *testing.T) {
	tests := []struct {
		name     string
		got      NotificationType
		expected string
	}{
		{"NotifySlack", NotifySlack, "slack"},
		{"NotifyDiscord", NotifyDiscord, "discord"},
		{"NotifyTelegram", NotifyTelegram, "telegram"},
		{"NotifyWebhook", NotifyWebhook, "webhook"},
		{"NotifyEmail", NotifyEmail, "email"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if string(tt.got) != tt.expected {
				t.Errorf("%s = %q, want %q", tt.name, tt.got, tt.expected)
			}
		})
	}
}

func TestExecutionModeConstants(t *testing.T) {
	tests := []struct {
		name     string
		got      ExecutionMode
		expected string
	}{
		{"ModeVM", ModeVM, "vm"},
		{"ModeServerless", ModeServerless, "serverless"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if string(tt.got) != tt.expected {
				t.Errorf("%s = %q, want %q", tt.name, tt.got, tt.expected)
			}
		})
	}
}

func TestCommandResultZeroValue(t *testing.T) {
	var cr CommandResult
	if cr.Output != "" {
		t.Errorf("zero-value Output = %q, want empty", cr.Output)
	}
	if cr.ExitCode != 0 {
		t.Errorf("zero-value ExitCode = %d, want 0", cr.ExitCode)
	}
	if cr.Error != nil {
		t.Errorf("zero-value Error = %v, want nil", cr.Error)
	}
}

func TestStepResultZeroValue(t *testing.T) {
	var sr StepResult
	if sr.Status != "" {
		t.Errorf("zero-value Status = %q, want empty", sr.Status)
	}
	if sr.Output != "" {
		t.Errorf("zero-value Output = %q, want empty", sr.Output)
	}
	if sr.ExitCode != 0 {
		t.Errorf("zero-value ExitCode = %d, want 0", sr.ExitCode)
	}
	if sr.Exports != nil {
		t.Errorf("zero-value Exports = %v, want nil", sr.Exports)
	}
	if sr.Error != nil {
		t.Errorf("zero-value Error = %v, want nil", sr.Error)
	}
}

func TestEventZeroValue(t *testing.T) {
	var e Event
	if e.Topic != "" {
		t.Errorf("zero-value Topic = %q, want empty", e.Topic)
	}
	if e.Payload != nil {
		t.Errorf("zero-value Payload = %v, want nil", e.Payload)
	}
}

func TestCostEstimateZeroValue(t *testing.T) {
	var ce CostEstimate
	if ce.HourlyCost != 0 {
		t.Errorf("zero-value HourlyCost = %f, want 0", ce.HourlyCost)
	}
	if ce.MonthlyCost != 0 {
		t.Errorf("zero-value MonthlyCost = %f, want 0", ce.MonthlyCost)
	}
	if ce.Currency != "" {
		t.Errorf("zero-value Currency = %q, want empty", ce.Currency)
	}
}

func TestCreateOptionsZeroValue(t *testing.T) {
	var co CreateOptions
	if co.InstanceCount != 0 {
		t.Errorf("zero-value InstanceCount = %d, want 0", co.InstanceCount)
	}
	if co.Mode != "" {
		t.Errorf("zero-value Mode = %q, want empty", string(co.Mode))
	}
	if co.Tags != nil {
		t.Errorf("zero-value Tags = %v, want nil", co.Tags)
	}
	if co.UseSpot {
		t.Error("zero-value UseSpot = true, want false")
	}
}

func TestInfrastructureZeroValue(t *testing.T) {
	var infra Infrastructure
	if infra.ID != "" {
		t.Errorf("zero-value ID = %q, want empty", infra.ID)
	}
	if infra.Provider != "" {
		t.Errorf("zero-value Provider = %q, want empty", string(infra.Provider))
	}
	if infra.Resources != nil {
		t.Errorf("zero-value Resources = %v, want nil", infra.Resources)
	}
	if infra.Status != "" {
		t.Errorf("zero-value Status = %q, want empty", infra.Status)
	}
}

func TestResourceZeroValue(t *testing.T) {
	var r Resource
	if r.ID != "" {
		t.Errorf("zero-value ID = %q, want empty", r.ID)
	}
	if r.PublicIP != "" {
		t.Errorf("zero-value PublicIP = %q, want empty", r.PublicIP)
	}
}

func TestInfraStatusZeroValue(t *testing.T) {
	var is InfraStatus
	if is.State != "" {
		t.Errorf("zero-value State = %q, want empty", is.State)
	}
	if is.Resources != nil {
		t.Errorf("zero-value Resources = %v, want nil", is.Resources)
	}
	if is.Message != "" {
		t.Errorf("zero-value Message = %q, want empty", is.Message)
	}
}
