package runner

import (
	"testing"

	"github.com/ThreatlessHQ/tango/v5/internal/core"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRunnerFactory_HostAlwaysAvailable(t *testing.T) {
	r, err := NewRunnerFromType(core.RunnerTypeHost, nil, "")
	require.NoError(t, err)
	assert.Equal(t, core.RunnerTypeHost, r.Type())
}

func TestRunnerFactory_EmptyTypeDefaultsToHost(t *testing.T) {
	r, err := NewRunnerFromType("", nil, "")
	require.NoError(t, err)
	assert.Equal(t, core.RunnerTypeHost, r.Type())
}

func TestRunnerFactory_DockerRegistered(t *testing.T) {
	_, ok := getFactory(core.RunnerTypeDocker)
	assert.True(t, ok, "docker factory should be registered via init()")
}

func TestRunnerFactory_SSHRegistered(t *testing.T) {
	_, ok := getFactory(core.RunnerTypeSSH)
	assert.True(t, ok, "ssh factory should be registered via init()")
}

func TestRunnerFactory_UnknownTypeReturnsError(t *testing.T) {
	_, err := NewRunnerFromType("quantum", nil, "")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "not available")
}

func TestRegisterRunnerFactory_Custom(t *testing.T) {
	customType := core.RunnerType("test-custom")
	RegisterRunnerFactory(customType, func(config *core.RunnerConfig, binaryPath string) (Runner, error) {
		return NewHostRunner(binaryPath), nil
	})
	defer func() {
		registeredFactoriesMu.Lock()
		delete(registeredFactories, customType)
		registeredFactoriesMu.Unlock()
	}()

	r, err := NewRunnerFromType(customType, nil, "")
	require.NoError(t, err)
	assert.Equal(t, core.RunnerTypeHost, r.Type())
}
