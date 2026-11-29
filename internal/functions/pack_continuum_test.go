package functions

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestContinuumFunctionConstants(t *testing.T) {
	assert.Equal(t, "continuum_scan", FnContinuumScan)
	assert.Equal(t, "continuum_status", FnContinuumStatus)
	assert.Equal(t, "continuum_export", FnContinuumExport)
}

func TestContinuumPackRegistered(t *testing.T) {
	allFns := AllFunctions()

	found := map[string]bool{
		FnContinuumScan:   false,
		FnContinuumStatus: false,
		FnContinuumExport: false,
	}

	for _, fn := range allFns {
		if _, ok := found[fn]; ok {
			found[fn] = true
		}
	}

	for name, registered := range found {
		assert.True(t, registered, "function %s should be in AllFunctions()", name)
	}
}

func TestContinuumCategoryRegistered(t *testing.T) {
	registry := FunctionRegistry()

	fns, ok := registry[CategoryContinuum]
	assert.True(t, ok, "CategoryContinuum should exist in FunctionRegistry")
	assert.Len(t, fns, 3)

	names := make([]string, 0, len(fns))
	for _, fn := range fns {
		names = append(names, fn.Name)
	}
	assert.Contains(t, names, FnContinuumScan)
	assert.Contains(t, names, FnContinuumStatus)
	assert.Contains(t, names, FnContinuumExport)
}

func TestContinuumFunctionsRegisteredOnVM(t *testing.T) {
	engine := NewScriptEngine()

	tests := []struct {
		expr   string
		errNil bool
	}{
		{"typeof continuum_scan === 'function'", true},
		{"typeof continuum_status === 'function'", true},
		{"typeof continuum_export === 'function'", true},
	}

	for _, tt := range tests {
		result, err := engine.EvaluateCondition(tt.expr, map[string]interface{}{})
		assert.NoError(t, err, "evaluating %s", tt.expr)
		assert.True(t, result, "expected %s to be true", tt.expr)
	}
}

func TestContinuumScanRequiresArgs(t *testing.T) {
	engine := NewScriptEngine()

	result, err := engine.Execute("continuum_scan()", map[string]interface{}{})
	assert.NoError(t, err)

	str, ok := result.(string)
	assert.True(t, ok)
	assert.Contains(t, str, "error:")
	assert.Contains(t, str, "requires at least 3 arguments")
}

func TestContinuumStatusRequiresArgs(t *testing.T) {
	engine := NewScriptEngine()

	result, err := engine.Execute("continuum_status()", map[string]interface{}{})
	assert.NoError(t, err)

	str, ok := result.(string)
	assert.True(t, ok)
	assert.Contains(t, str, "error:")
	assert.Contains(t, str, "requires 1 argument")
}

func TestContinuumExportRequiresArgs(t *testing.T) {
	engine := NewScriptEngine()

	result, err := engine.Execute("continuum_export()", map[string]interface{}{})
	assert.NoError(t, err)

	str, ok := result.(string)
	assert.True(t, ok)
	assert.Contains(t, str, "error:")
	assert.Contains(t, str, "requires at least 2 arguments")
}

func TestContinuumScanNoClient(t *testing.T) {
	engine := NewScriptEngine()

	result, err := engine.Execute(
		`continuum_scan("https://example.com", "full", "/tmp/out.jsonl")`,
		map[string]interface{}{},
	)
	assert.NoError(t, err)

	str, ok := result.(string)
	assert.True(t, ok)
	assert.Contains(t, str, "error:")
	assert.Contains(t, str, "continuum client not initialized")
}

func TestContinuumStatusNoClient(t *testing.T) {
	engine := NewScriptEngine()

	result, err := engine.Execute(
		`continuum_status("some-uuid")`,
		map[string]interface{}{},
	)
	assert.NoError(t, err)

	str, ok := result.(string)
	assert.True(t, ok)
	assert.Contains(t, str, "error:")
	assert.Contains(t, str, "continuum client not initialized")
}

func TestContinuumExportNoClient(t *testing.T) {
	engine := NewScriptEngine()

	result, err := engine.Execute(
		`continuum_export("some-uuid", "/tmp/out.jsonl")`,
		map[string]interface{}{},
	)
	assert.NoError(t, err)

	str, ok := result.(string)
	assert.True(t, ok)
	assert.Contains(t, str, "error:")
	assert.Contains(t, str, "continuum client not initialized")
}
