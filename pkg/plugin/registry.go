package plugin

import (
	"fmt"
	"sync"

	"github.com/ThreatlessHQ/tango/v5/pkg/contract"
)

// Registry holds all registered plugin implementations. It is safe for
// concurrent use from multiple goroutines.
type Registry struct {
	mu sync.RWMutex

	runners         map[contract.RunnerType]contract.Runner
	stepExecutors   map[string]contract.StepExecutorPlugin
	functionPacks   map[string]contract.FunctionPack
	storageBackends map[string]contract.StorageBackend
	notifiers       map[contract.NotificationType]contract.NotificationChannel
	eventBrokers    map[string]contract.EventBroker
	cloudProviders  map[contract.ProviderType]contract.CloudProvider
}

// NewRegistry returns an initialized, empty Registry.
func NewRegistry() *Registry {
	return &Registry{
		runners:         make(map[contract.RunnerType]contract.Runner),
		stepExecutors:   make(map[string]contract.StepExecutorPlugin),
		functionPacks:   make(map[string]contract.FunctionPack),
		storageBackends: make(map[string]contract.StorageBackend),
		notifiers:       make(map[contract.NotificationType]contract.NotificationChannel),
		eventBrokers:    make(map[string]contract.EventBroker),
		cloudProviders:  make(map[contract.ProviderType]contract.CloudProvider),
	}
}

// --- Runners ---

// RegisterRunner registers a runner under its declared type.
func (r *Registry) RegisterRunner(runner contract.Runner) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.runners[runner.Type()] = runner
}

// GetRunner returns the runner registered for the given type, or an error if none.
func (r *Registry) GetRunner(t contract.RunnerType) (contract.Runner, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	runner, ok := r.runners[t]
	if !ok {
		return nil, fmt.Errorf("no runner registered for type %q", t)
	}
	return runner, nil
}

// ListRunners returns the types of all registered runners.
func (r *Registry) ListRunners() []contract.RunnerType {
	r.mu.RLock()
	defer r.mu.RUnlock()
	types := make([]contract.RunnerType, 0, len(r.runners))
	for t := range r.runners {
		types = append(types, t)
	}
	return types
}

// --- Step Executors ---

// RegisterStepExecutor registers a step executor under its name.
func (r *Registry) RegisterStepExecutor(executor contract.StepExecutorPlugin) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.stepExecutors[executor.Name()] = executor
}

// GetStepExecutor returns the step executor registered under the given name.
func (r *Registry) GetStepExecutor(name string) (contract.StepExecutorPlugin, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	exec, ok := r.stepExecutors[name]
	if !ok {
		return nil, fmt.Errorf("no step executor registered with name %q", name)
	}
	return exec, nil
}

// GetStepExecutorForType returns the first registered step executor that handles
// the given step type.
func (r *Registry) GetStepExecutorForType(t contract.StepType) (contract.StepExecutorPlugin, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	for _, exec := range r.stepExecutors {
		for _, st := range exec.StepTypes() {
			if st == t {
				return exec, nil
			}
		}
	}
	return nil, fmt.Errorf("no step executor registered for step type %q", t)
}

// ListStepExecutors returns the names of all registered step executors.
func (r *Registry) ListStepExecutors() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	names := make([]string, 0, len(r.stepExecutors))
	for name := range r.stepExecutors {
		names = append(names, name)
	}
	return names
}

// --- Function Packs ---

// RegisterFunctionPack registers a function pack under its name.
func (r *Registry) RegisterFunctionPack(pack contract.FunctionPack) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.functionPacks[pack.Name()] = pack
}

// GetFunctionPack returns the function pack registered under the given name.
func (r *Registry) GetFunctionPack(name string) (contract.FunctionPack, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	pack, ok := r.functionPacks[name]
	if !ok {
		return nil, fmt.Errorf("no function pack registered with name %q", name)
	}
	return pack, nil
}

// ListFunctionPacks returns the names of all registered function packs.
func (r *Registry) ListFunctionPacks() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	names := make([]string, 0, len(r.functionPacks))
	for name := range r.functionPacks {
		names = append(names, name)
	}
	return names
}

// --- Storage Backends ---

// RegisterStorage registers a storage backend under the given name.
func (r *Registry) RegisterStorage(name string, backend contract.StorageBackend) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.storageBackends[name] = backend
}

// GetStorage returns the storage backend registered under the given name.
func (r *Registry) GetStorage(name string) (contract.StorageBackend, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	backend, ok := r.storageBackends[name]
	if !ok {
		return nil, fmt.Errorf("no storage backend registered with name %q", name)
	}
	return backend, nil
}

// ListStorage returns the names of all registered storage backends.
func (r *Registry) ListStorage() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	names := make([]string, 0, len(r.storageBackends))
	for name := range r.storageBackends {
		names = append(names, name)
	}
	return names
}

// --- Notifiers ---

// RegisterNotifier registers a notification channel under its declared type.
func (r *Registry) RegisterNotifier(channel contract.NotificationChannel) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.notifiers[channel.Type()] = channel
}

// GetNotifier returns the notification channel registered for the given type.
func (r *Registry) GetNotifier(t contract.NotificationType) (contract.NotificationChannel, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	channel, ok := r.notifiers[t]
	if !ok {
		return nil, fmt.Errorf("no notifier registered for type %q", t)
	}
	return channel, nil
}

// ListNotifiers returns the types of all registered notification channels.
func (r *Registry) ListNotifiers() []contract.NotificationType {
	r.mu.RLock()
	defer r.mu.RUnlock()
	types := make([]contract.NotificationType, 0, len(r.notifiers))
	for t := range r.notifiers {
		types = append(types, t)
	}
	return types
}

// --- Event Brokers ---

// RegisterEventBroker registers an event broker under the given name.
func (r *Registry) RegisterEventBroker(name string, broker contract.EventBroker) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.eventBrokers[name] = broker
}

// GetEventBroker returns the event broker registered under the given name.
func (r *Registry) GetEventBroker(name string) (contract.EventBroker, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	broker, ok := r.eventBrokers[name]
	if !ok {
		return nil, fmt.Errorf("no event broker registered with name %q", name)
	}
	return broker, nil
}

// ListEventBrokers returns the names of all registered event brokers.
func (r *Registry) ListEventBrokers() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	names := make([]string, 0, len(r.eventBrokers))
	for name := range r.eventBrokers {
		names = append(names, name)
	}
	return names
}

// --- Cloud Providers ---

// RegisterCloudProvider registers a cloud provider under its declared type.
func (r *Registry) RegisterCloudProvider(provider contract.CloudProvider) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.cloudProviders[provider.Type()] = provider
}

// GetCloudProvider returns the cloud provider registered for the given type.
func (r *Registry) GetCloudProvider(t contract.ProviderType) (contract.CloudProvider, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	provider, ok := r.cloudProviders[t]
	if !ok {
		return nil, fmt.Errorf("no cloud provider registered for type %q", t)
	}
	return provider, nil
}

// ListCloudProviders returns the types of all registered cloud providers.
func (r *Registry) ListCloudProviders() []contract.ProviderType {
	r.mu.RLock()
	defer r.mu.RUnlock()
	types := make([]contract.ProviderType, 0, len(r.cloudProviders))
	for t := range r.cloudProviders {
		types = append(types, t)
	}
	return types
}

// --- Reset ---

// Reset clears all registered plugins, returning the registry to its initial state.
// This is primarily useful in tests.
func (r *Registry) Reset() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.runners = make(map[contract.RunnerType]contract.Runner)
	r.stepExecutors = make(map[string]contract.StepExecutorPlugin)
	r.functionPacks = make(map[string]contract.FunctionPack)
	r.storageBackends = make(map[string]contract.StorageBackend)
	r.notifiers = make(map[contract.NotificationType]contract.NotificationChannel)
	r.eventBrokers = make(map[string]contract.EventBroker)
	r.cloudProviders = make(map[contract.ProviderType]contract.CloudProvider)
}

// --- Global default registry ---

var defaultRegistry = NewRegistry()

// Default returns the global default registry used by package-level functions.
func Default() *Registry { return defaultRegistry }

func RegisterRunner(r contract.Runner)                         { defaultRegistry.RegisterRunner(r) }
func GetRunner(t contract.RunnerType) (contract.Runner, error) { return defaultRegistry.GetRunner(t) }
func ListRunners() []contract.RunnerType                       { return defaultRegistry.ListRunners() }

func RegisterStepExecutor(p contract.StepExecutorPlugin) { defaultRegistry.RegisterStepExecutor(p) }
func GetStepExecutor(name string) (contract.StepExecutorPlugin, error) {
	return defaultRegistry.GetStepExecutor(name)
}
func GetStepExecutorForType(t contract.StepType) (contract.StepExecutorPlugin, error) {
	return defaultRegistry.GetStepExecutorForType(t)
}
func ListStepExecutors() []string { return defaultRegistry.ListStepExecutors() }

func RegisterFunctionPack(p contract.FunctionPack) { defaultRegistry.RegisterFunctionPack(p) }
func GetFunctionPack(name string) (contract.FunctionPack, error) {
	return defaultRegistry.GetFunctionPack(name)
}
func ListFunctionPacks() []string { return defaultRegistry.ListFunctionPacks() }

func RegisterStorage(name string, s contract.StorageBackend) {
	defaultRegistry.RegisterStorage(name, s)
}
func GetStorage(name string) (contract.StorageBackend, error) {
	return defaultRegistry.GetStorage(name)
}
func ListStorages() []string { return defaultRegistry.ListStorage() }

func RegisterNotifier(n contract.NotificationChannel) { defaultRegistry.RegisterNotifier(n) }
func GetNotifier(t contract.NotificationType) (contract.NotificationChannel, error) {
	return defaultRegistry.GetNotifier(t)
}
func ListNotifiers() []contract.NotificationType { return defaultRegistry.ListNotifiers() }

func RegisterEventBroker(name string, b contract.EventBroker) {
	defaultRegistry.RegisterEventBroker(name, b)
}
func GetEventBroker(name string) (contract.EventBroker, error) {
	return defaultRegistry.GetEventBroker(name)
}
func ListEventBrokers() []string { return defaultRegistry.ListEventBrokers() }

func RegisterCloudProvider(p contract.CloudProvider) { defaultRegistry.RegisterCloudProvider(p) }
func GetCloudProvider(t contract.ProviderType) (contract.CloudProvider, error) {
	return defaultRegistry.GetCloudProvider(t)
}
func ListCloudProviders() []contract.ProviderType { return defaultRegistry.ListCloudProviders() }

func ResetDefault() { defaultRegistry.Reset() }
