package plugin

import (
	"context"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ThreatlessHQ/tango/v5/pkg/contract"
)

// ---------------------------------------------------------------------------
// Mock implementations
// ---------------------------------------------------------------------------

type mockRunner struct {
	runnerType contract.RunnerType
	remote     bool
}

func (m mockRunner) Execute(_ context.Context, cmd string) (*contract.CommandResult, error) {
	return &contract.CommandResult{Output: cmd, ExitCode: 0}, nil
}
func (m mockRunner) Setup(_ context.Context) error                       { return nil }
func (m mockRunner) Cleanup(_ context.Context) error                     { return nil }
func (m mockRunner) Type() contract.RunnerType                           { return m.runnerType }
func (m mockRunner) IsRemote() bool                                      { return m.remote }
func (m mockRunner) CopyFromRemote(_ context.Context, _, _ string) error { return nil }
func (m mockRunner) SetPIDCallbacks(_, _ contract.PIDCallback)           {}

type mockStepExecutor struct {
	name      string
	stepTypes []contract.StepType
}

func (m mockStepExecutor) Name() string                   { return m.name }
func (m mockStepExecutor) StepTypes() []contract.StepType { return m.stepTypes }
func (m mockStepExecutor) Execute(_ context.Context, step contract.StepData, _ contract.ExecutionContext) (*contract.StepResult, error) {
	return &contract.StepResult{Status: "done", Output: step.GetName()}, nil
}

type mockFunctionPack struct {
	name     string
	category string
	deps     []string
}

func (m mockFunctionPack) Name() string                         { return m.name }
func (m mockFunctionPack) Category() string                     { return m.category }
func (m mockFunctionPack) Register(_ contract.FunctionVM) error { return nil }
func (m mockFunctionPack) Dependencies() []string               { return m.deps }

type mockStorage struct{}

func (m mockStorage) Upload(_ context.Context, _ string, _ io.Reader, _ string) error { return nil }
func (m mockStorage) Download(_ context.Context, key string) (io.ReadCloser, error) {
	return io.NopCloser(strings.NewReader(key)), nil
}
func (m mockStorage) Delete(_ context.Context, _ string) error         { return nil }
func (m mockStorage) Exists(_ context.Context, _ string) (bool, error) { return true, nil }
func (m mockStorage) List(_ context.Context, _ string) ([]string, error) {
	return nil, nil
}
func (m mockStorage) PresignedURL(_ context.Context, key string, _ time.Duration) (string, error) {
	return "https://example.com/" + key, nil
}

type mockNotifier struct {
	notifType contract.NotificationType
}

func (m mockNotifier) Send(_ context.Context, _ string, _ map[string]string) error { return nil }
func (m mockNotifier) Type() contract.NotificationType                             { return m.notifType }
func (m mockNotifier) Validate() error                                             { return nil }

type mockEventBroker struct{}

func (m mockEventBroker) Publish(_ context.Context, _ string, _ map[string]interface{}) error {
	return nil
}
func (m mockEventBroker) Subscribe(_ context.Context, _ string, _ contract.EventHandler) (func(), error) {
	return func() {}, nil
}
func (m mockEventBroker) Close() error { return nil }

type mockCloudProvider struct {
	providerType contract.ProviderType
}

func (m mockCloudProvider) Validate(_ context.Context) error { return nil }
func (m mockCloudProvider) EstimateCost(_ contract.ExecutionMode, _ int) (*contract.CostEstimate, error) {
	return &contract.CostEstimate{HourlyCost: 0.05, MonthlyCost: 36.0, Currency: "USD"}, nil
}
func (m mockCloudProvider) CreateInfrastructure(_ context.Context, _ *contract.CreateOptions) (*contract.Infrastructure, error) {
	return &contract.Infrastructure{ID: "infra-1", Provider: m.providerType, Status: "running"}, nil
}
func (m mockCloudProvider) DestroyInfrastructure(_ context.Context, _ *contract.Infrastructure) error {
	return nil
}
func (m mockCloudProvider) GetStatus(_ context.Context, _ *contract.Infrastructure) (*contract.InfraStatus, error) {
	return &contract.InfraStatus{State: "running", Message: "ok"}, nil
}
func (m mockCloudProvider) Type() contract.ProviderType { return m.providerType }

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

func TestRegisterAndGetRunner(t *testing.T) {
	reg := NewRegistry()
	host := mockRunner{runnerType: contract.RunnerHost, remote: false}
	reg.RegisterRunner(host)

	got, err := reg.GetRunner(contract.RunnerHost)
	if err != nil {
		t.Fatalf("GetRunner(host): unexpected error: %v", err)
	}
	if got.Type() != contract.RunnerHost {
		t.Errorf("got Type() = %q, want %q", got.Type(), contract.RunnerHost)
	}
	if got.IsRemote() {
		t.Error("host runner should not be remote")
	}
}

func TestGetRunnerNotRegistered(t *testing.T) {
	reg := NewRegistry()
	_, err := reg.GetRunner(contract.RunnerDocker)
	if err == nil {
		t.Fatal("expected error for unregistered runner, got nil")
	}
	if !strings.Contains(err.Error(), "docker") {
		t.Errorf("error should mention runner type: %v", err)
	}
}

func TestListRunners(t *testing.T) {
	reg := NewRegistry()
	reg.RegisterRunner(mockRunner{runnerType: contract.RunnerHost})
	reg.RegisterRunner(mockRunner{runnerType: contract.RunnerSSH, remote: true})

	types := reg.ListRunners()
	if len(types) != 2 {
		t.Fatalf("ListRunners() returned %d items, want 2", len(types))
	}

	found := make(map[contract.RunnerType]bool)
	for _, rt := range types {
		found[rt] = true
	}
	if !found[contract.RunnerHost] {
		t.Error("missing RunnerHost in list")
	}
	if !found[contract.RunnerSSH] {
		t.Error("missing RunnerSSH in list")
	}
}

func TestRegisterAndGetStepExecutor(t *testing.T) {
	reg := NewRegistry()
	exec := mockStepExecutor{
		name:      "bash-executor",
		stepTypes: []contract.StepType{contract.StepBash, contract.StepRemoteBash},
	}
	reg.RegisterStepExecutor(exec)

	t.Run("get by name", func(t *testing.T) {
		got, err := reg.GetStepExecutor("bash-executor")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Name() != "bash-executor" {
			t.Errorf("Name() = %q, want %q", got.Name(), "bash-executor")
		}
	})

	t.Run("get by name not found", func(t *testing.T) {
		_, err := reg.GetStepExecutor("nonexistent")
		if err == nil {
			t.Fatal("expected error for unregistered executor")
		}
	})
}

func TestGetStepExecutorForType(t *testing.T) {
	reg := NewRegistry()
	exec := mockStepExecutor{
		name:      "multi-executor",
		stepTypes: []contract.StepType{contract.StepHTTP, contract.StepLLM, contract.StepAgent},
	}
	reg.RegisterStepExecutor(exec)

	for _, st := range []contract.StepType{contract.StepHTTP, contract.StepLLM, contract.StepAgent} {
		t.Run(string(st), func(t *testing.T) {
			got, err := reg.GetStepExecutorForType(st)
			if err != nil {
				t.Fatalf("unexpected error for type %q: %v", st, err)
			}
			if got.Name() != "multi-executor" {
				t.Errorf("Name() = %q, want %q", got.Name(), "multi-executor")
			}
		})
	}

	t.Run("unregistered type", func(t *testing.T) {
		_, err := reg.GetStepExecutorForType(contract.StepForeach)
		if err == nil {
			t.Fatal("expected error for unregistered step type")
		}
	})
}

func TestRegisterAndGetFunctionPack(t *testing.T) {
	reg := NewRegistry()
	pack := mockFunctionPack{name: "core-utils", category: "utility", deps: []string{"net"}}
	reg.RegisterFunctionPack(pack)

	t.Run("get", func(t *testing.T) {
		got, err := reg.GetFunctionPack("core-utils")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Name() != "core-utils" {
			t.Errorf("Name() = %q, want %q", got.Name(), "core-utils")
		}
		if got.Category() != "utility" {
			t.Errorf("Category() = %q, want %q", got.Category(), "utility")
		}
		deps := got.Dependencies()
		if len(deps) != 1 || deps[0] != "net" {
			t.Errorf("Dependencies() = %v, want [net]", deps)
		}
	})

	t.Run("list", func(t *testing.T) {
		names := reg.ListFunctionPacks()
		if len(names) != 1 || names[0] != "core-utils" {
			t.Errorf("ListFunctionPacks() = %v, want [core-utils]", names)
		}
	})

	t.Run("not found", func(t *testing.T) {
		_, err := reg.GetFunctionPack("nonexistent")
		if err == nil {
			t.Fatal("expected error for unregistered function pack")
		}
	})
}

func TestRegisterAndGetStorage(t *testing.T) {
	reg := NewRegistry()
	reg.RegisterStorage("s3", mockStorage{})
	reg.RegisterStorage("local", mockStorage{})

	t.Run("get s3", func(t *testing.T) {
		got, err := reg.GetStorage("s3")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		exists, err := got.Exists(context.Background(), "test-key")
		if err != nil {
			t.Fatalf("Exists() error: %v", err)
		}
		if !exists {
			t.Error("mock Exists() should return true")
		}
	})

	t.Run("list", func(t *testing.T) {
		names := reg.ListStorage()
		if len(names) != 2 {
			t.Fatalf("ListStorage() returned %d items, want 2", len(names))
		}
	})

	t.Run("not found", func(t *testing.T) {
		_, err := reg.GetStorage("gcs")
		if err == nil {
			t.Fatal("expected error for unregistered storage backend")
		}
	})
}

func TestRegisterAndGetNotifier(t *testing.T) {
	reg := NewRegistry()
	reg.RegisterNotifier(mockNotifier{notifType: contract.NotifySlack})
	reg.RegisterNotifier(mockNotifier{notifType: contract.NotifyEmail})

	t.Run("get slack", func(t *testing.T) {
		got, err := reg.GetNotifier(contract.NotifySlack)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Type() != contract.NotifySlack {
			t.Errorf("Type() = %q, want %q", got.Type(), contract.NotifySlack)
		}
	})

	t.Run("list", func(t *testing.T) {
		types := reg.ListNotifiers()
		if len(types) != 2 {
			t.Fatalf("ListNotifiers() returned %d items, want 2", len(types))
		}
	})

	t.Run("not found", func(t *testing.T) {
		_, err := reg.GetNotifier(contract.NotifyDiscord)
		if err == nil {
			t.Fatal("expected error for unregistered notifier")
		}
	})
}

func TestRegisterAndGetEventBroker(t *testing.T) {
	reg := NewRegistry()
	reg.RegisterEventBroker("redis", mockEventBroker{})

	t.Run("get", func(t *testing.T) {
		got, err := reg.GetEventBroker("redis")
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if err := got.Publish(context.Background(), "test.topic", nil); err != nil {
			t.Errorf("Publish() error: %v", err)
		}
	})

	t.Run("list", func(t *testing.T) {
		names := reg.ListEventBrokers()
		if len(names) != 1 || names[0] != "redis" {
			t.Errorf("ListEventBrokers() = %v, want [redis]", names)
		}
	})

	t.Run("not found", func(t *testing.T) {
		_, err := reg.GetEventBroker("kafka")
		if err == nil {
			t.Fatal("expected error for unregistered event broker")
		}
	})
}

func TestRegisterAndGetCloudProvider(t *testing.T) {
	reg := NewRegistry()
	reg.RegisterCloudProvider(mockCloudProvider{providerType: contract.ProviderAWS})
	reg.RegisterCloudProvider(mockCloudProvider{providerType: contract.ProviderGCP})

	t.Run("get aws", func(t *testing.T) {
		got, err := reg.GetCloudProvider(contract.ProviderAWS)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if got.Type() != contract.ProviderAWS {
			t.Errorf("Type() = %q, want %q", got.Type(), contract.ProviderAWS)
		}
	})

	t.Run("estimate cost", func(t *testing.T) {
		got, err := reg.GetCloudProvider(contract.ProviderGCP)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		est, err := got.EstimateCost(contract.ModeVM, 3)
		if err != nil {
			t.Fatalf("EstimateCost() error: %v", err)
		}
		if est.Currency != "USD" {
			t.Errorf("Currency = %q, want %q", est.Currency, "USD")
		}
	})

	t.Run("list", func(t *testing.T) {
		types := reg.ListCloudProviders()
		if len(types) != 2 {
			t.Fatalf("ListCloudProviders() returned %d items, want 2", len(types))
		}
	})

	t.Run("not found", func(t *testing.T) {
		_, err := reg.GetCloudProvider(contract.ProviderHetzner)
		if err == nil {
			t.Fatal("expected error for unregistered cloud provider")
		}
	})
}

func TestReset(t *testing.T) {
	reg := NewRegistry()

	reg.RegisterRunner(mockRunner{runnerType: contract.RunnerHost})
	reg.RegisterStepExecutor(mockStepExecutor{name: "bash", stepTypes: []contract.StepType{contract.StepBash}})
	reg.RegisterFunctionPack(mockFunctionPack{name: "core"})
	reg.RegisterStorage("s3", mockStorage{})
	reg.RegisterNotifier(mockNotifier{notifType: contract.NotifySlack})
	reg.RegisterEventBroker("redis", mockEventBroker{})
	reg.RegisterCloudProvider(mockCloudProvider{providerType: contract.ProviderAWS})

	if len(reg.ListRunners()) == 0 {
		t.Fatal("pre-reset: expected at least one runner")
	}

	reg.Reset()

	if n := len(reg.ListRunners()); n != 0 {
		t.Errorf("post-reset: ListRunners() = %d, want 0", n)
	}
	if n := len(reg.ListStepExecutors()); n != 0 {
		t.Errorf("post-reset: ListStepExecutors() = %d, want 0", n)
	}
	if n := len(reg.ListFunctionPacks()); n != 0 {
		t.Errorf("post-reset: ListFunctionPacks() = %d, want 0", n)
	}
	if n := len(reg.ListStorage()); n != 0 {
		t.Errorf("post-reset: ListStorage() = %d, want 0", n)
	}
	if n := len(reg.ListNotifiers()); n != 0 {
		t.Errorf("post-reset: ListNotifiers() = %d, want 0", n)
	}
	if n := len(reg.ListEventBrokers()); n != 0 {
		t.Errorf("post-reset: ListEventBrokers() = %d, want 0", n)
	}
	if n := len(reg.ListCloudProviders()); n != 0 {
		t.Errorf("post-reset: ListCloudProviders() = %d, want 0", n)
	}

	if _, err := reg.GetRunner(contract.RunnerHost); err == nil {
		t.Error("post-reset: GetRunner should return error")
	}
	if _, err := reg.GetStepExecutor("bash"); err == nil {
		t.Error("post-reset: GetStepExecutor should return error")
	}
}

func TestConcurrentAccess(t *testing.T) {
	reg := NewRegistry()
	const goroutines = 50
	const iterations = 100

	var wg sync.WaitGroup
	wg.Add(goroutines)

	for i := 0; i < goroutines; i++ {
		go func(id int) {
			defer wg.Done()
			for j := 0; j < iterations; j++ {
				rt := contract.RunnerType(fmt.Sprintf("runner-%d", id))
				reg.RegisterRunner(mockRunner{runnerType: rt})
				reg.GetRunner(rt) //nolint:errcheck
				reg.ListRunners()

				name := fmt.Sprintf("exec-%d-%d", id, j)
				reg.RegisterStepExecutor(mockStepExecutor{
					name:      name,
					stepTypes: []contract.StepType{contract.StepBash},
				})
				reg.GetStepExecutor(name) //nolint:errcheck
				reg.ListStepExecutors()

				reg.RegisterFunctionPack(mockFunctionPack{name: fmt.Sprintf("pack-%d", id)})
				reg.ListFunctionPacks()

				reg.RegisterStorage(fmt.Sprintf("store-%d", id), mockStorage{})
				reg.ListStorage()

				reg.RegisterNotifier(mockNotifier{notifType: contract.NotificationType(fmt.Sprintf("notif-%d", id))})
				reg.ListNotifiers()

				reg.RegisterEventBroker(fmt.Sprintf("broker-%d", id), mockEventBroker{})
				reg.ListEventBrokers()

				reg.RegisterCloudProvider(mockCloudProvider{providerType: contract.ProviderType(fmt.Sprintf("cloud-%d", id))})
				reg.ListCloudProviders()
			}
		}(i)
	}

	wg.Wait()

	if len(reg.ListRunners()) == 0 {
		t.Error("expected runners after concurrent registration")
	}
	if len(reg.ListStepExecutors()) == 0 {
		t.Error("expected step executors after concurrent registration")
	}
}
