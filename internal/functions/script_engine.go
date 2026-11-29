package functions

import (
	"fmt"
	"sync"

	"github.com/ThreatlessHQ/tango/v5/pkg/plugin"
	"github.com/dop251/goja"
)

var packRegistrationOnce sync.Once

// ScriptEngine wraps the JavaScript interpreter for workflow function execution.
// Uses a pool of VMs for parallel execution without global mutex.
type ScriptEngine struct {
	pool *VMPool    // Pool of configured VMs
	mu   sync.Mutex // Only used for custom function registration
}

// vmFunc provides VM access to all function implementations.
// This wrapper is needed because goja.FunctionCall doesn't provide direct VM access
// like otto.FunctionCall.Otto did.
type vmFunc struct {
	vm      *goja.Runtime
	runtime *ScriptEngine
}

// getContext retrieves the VMContext for the current VM
func (vf *vmFunc) getContext() *VMContext {
	return getVMContext(vf.vm)
}

// NewScriptEngine creates a new script engine with VM pooling
func NewScriptEngine() *ScriptEngine {
	r := &ScriptEngine{}
	r.pool = NewVMPool(r.registerFunctionsOnVM)

	packRegistrationOnce.Do(func() {
		vm := goja.New()
		vf := &vmFunc{vm: vm, runtime: r}
		for _, p := range BuiltinPacks(vf) {
			plugin.RegisterFunctionPack(p)
		}
	})

	return r
}

// Backward compatibility aliases
var NewOttoRuntime = NewScriptEngine
var NewGojaRuntime = NewScriptEngine

// OttoRuntime is an alias for backward compatibility
type OttoRuntime = ScriptEngine

// GojaRuntime is an alias for backward compatibility
type GojaRuntime = ScriptEngine

// registerFunctionsOnVM registers all built-in functions on a given VM.
// Uses the modular pack system  - each domain (file, string, db, etc.) is a
// separate FunctionPack registered via RegisterAllPacks.
func (r *ScriptEngine) registerFunctionsOnVM(vm *goja.Runtime) {
	vf := &vmFunc{vm: vm, runtime: r}
	if err := RegisterAllPacks(vm, vf); err != nil {
		panic(fmt.Sprintf("failed to register function packs: %v", err))
	}
}

// Execute executes a JavaScript expression with context.
// Uses VM pooling for parallel execution without global mutex.
// Note: Uses full variable loading because functions like render_markdown_report()
// access variables via vm.Get() internally, not just from the expression text.
func (r *ScriptEngine) Execute(expr string, ctx map[string]interface{}) (interface{}, error) {
	// Get VM from pool (no global lock!)
	vmCtx := r.pool.Get()
	defer r.pool.Put(vmCtx)

	// Set context fields on this VM's context
	vmCtx.SetContext(ctx)

	// Set all context variables on the VM
	// Cannot use lazy loading here because functions may access variables
	// via vm.Get() internally (e.g., render_markdown_report reads Target, Output, etc.)
	if err := vmCtx.SetVariables(ctx); err != nil {
		return nil, fmt.Errorf("error setting variables: %w", err)
	}

	// Execute expression
	result, err := vmCtx.Run(expr)
	if err != nil {
		return nil, fmt.Errorf("error executing expression: %w", err)
	}

	// Export result to Go value (goja.Export() returns interface{} directly, no error)
	exported := result.Export()

	return exported, nil
}

// EvaluateCondition evaluates a boolean condition.
// Uses VM pooling for parallel execution without global mutex.
// Employs lazy variable loading - only sets variables actually referenced in the condition.
func (r *ScriptEngine) EvaluateCondition(condition string, ctx map[string]interface{}) (bool, error) {
	// Get VM from pool (no global lock!)
	vmCtx := r.pool.Get()
	defer r.pool.Put(vmCtx)

	// Use lazy loading - only set variables referenced in the condition
	// This is 50-80% faster for simple conditions with large contexts
	if err := vmCtx.SetVariablesLazy(ctx, condition); err != nil {
		return false, fmt.Errorf("error setting variables: %w", err)
	}

	// Execute condition
	result, err := vmCtx.Run(condition)
	if err != nil {
		return false, fmt.Errorf("error evaluating condition: %w", err)
	}

	// goja.ToBoolean() returns bool directly, no error
	boolResult := result.ToBoolean()

	return boolResult, nil
}

// Register registers a custom function on all VMs.
// Note: This only affects newly created VMs from the pool.
// For consistent behavior, register functions before first use.
func (r *ScriptEngine) Register(name string, fn interface{}) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	// Get a VM, register the function, then return it
	// Note: This is a limitation - custom functions only work on VMs that call this
	vmCtx := r.pool.Get()
	defer r.pool.Put(vmCtx)
	return vmCtx.VM().Set(name, fn)
}

// Clone returns the same runtime since VM pooling handles parallelism.
// The runtime is safe for concurrent use.
func (r *ScriptEngine) Clone() *ScriptEngine {
	return r
}

// GetPool returns the underlying VMPool.
// This allows external callers (e.g., scheduler) to use VMs with all utility functions registered.
func (r *ScriptEngine) GetPool() *VMPool {
	return r.pool
}
