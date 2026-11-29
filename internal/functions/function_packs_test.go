package functions

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestBuiltinPacks_Count(t *testing.T) {
	vf := &vmFunc{}
	packs := BuiltinPacks(vf)
	assert.Equal(t, 16, len(packs), "expected 16 built-in packs")
}

func TestBuiltinPacks_UniqueNames(t *testing.T) {
	vf := &vmFunc{}
	packs := BuiltinPacks(vf)
	seen := make(map[string]bool)
	for _, p := range packs {
		name := p.Name()
		require.False(t, seen[name], "duplicate pack name: %s", name)
		seen[name] = true
		assert.NotEmpty(t, p.Category(), "pack %s has empty category", name)
	}
}

func TestBuiltinPacks_TotalFunctions(t *testing.T) {
	engine := NewScriptEngine()
	vmCtx := engine.pool.Get()
	defer engine.pool.Put(vmCtx)

	vf := &vmFunc{vm: vmCtx.vm, runtime: engine}
	packs := BuiltinPacks(vf)

	total := 0
	for _, p := range packs {
		pack := p.(*pack)
		total += len(pack.fns)
	}
	assert.GreaterOrEqual(t, total, 220, "should register at least 220 functions across all packs")
}

func TestRegisterAllPacks(t *testing.T) {
	engine := NewScriptEngine()
	vmCtx := engine.pool.Get()
	defer engine.pool.Put(vmCtx)

	vf := &vmFunc{vm: vmCtx.vm, runtime: engine}
	err := RegisterAllPacks(vmCtx.vm, vf)
	require.NoError(t, err)

	spot := []string{
		FnFileExists, FnTrim, FnBash, FnHttpGet, FnCdnUpload,
		FnDBUpdate, FnSSHExec, FnTmuxRun, FnLLMInvoke,
		FnNotifyTelegram, FnSortUnix, FnJQ, FnRenderMarkdownReport,
		FnInterestingUrls, FnGoGetter, FnEnsureFreshResolvers,
	}
	for _, fn := range spot {
		v := vmCtx.vm.Get(fn)
		assert.NotNil(t, v, "function %s should be registered", fn)
	}
}

func TestGojaVM_Adapter(t *testing.T) {
	engine := NewScriptEngine()
	vmCtx := engine.pool.Get()
	defer engine.pool.Put(vmCtx)

	adapter := &gojaVM{vm: vmCtx.vm}

	err := adapter.Set("test_val", 42)
	require.NoError(t, err)

	val, ok := adapter.Get("test_val")
	assert.True(t, ok)
	assert.Equal(t, int64(42), val)

	_, ok = adapter.Get("nonexistent")
	assert.False(t, ok)

	result, err := adapter.RunScript("1 + 2", nil)
	require.NoError(t, err)
	assert.Equal(t, int64(3), result)
}
