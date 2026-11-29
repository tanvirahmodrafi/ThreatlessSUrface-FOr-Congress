package functions

import (
	"fmt"

	"github.com/ThreatlessHQ/tango/v5/pkg/contract"
	"github.com/dop251/goja"
)

// gojaVM adapts *goja.Runtime to the contract.FunctionVM interface.
type gojaVM struct{ vm *goja.Runtime }

func (g *gojaVM) Set(name string, fn interface{}) error { return g.vm.Set(name, fn) }

func (g *gojaVM) Get(name string) (interface{}, bool) {
	v := g.vm.Get(name)
	if v == nil || goja.IsUndefined(v) {
		return nil, false
	}
	return v.Export(), true
}

func (g *gojaVM) RunScript(expr string, ctx map[string]interface{}) (interface{}, error) {
	for k, v := range ctx {
		_ = g.vm.Set(k, v)
	}
	result, err := g.vm.RunString(expr)
	if err != nil {
		return nil, err
	}
	return result.Export(), nil
}

// pack is a concrete FunctionPack backed by a name→function map.
type pack struct {
	name     string
	category string
	deps     []string
	fns      map[string]interface{}
}

func (p *pack) Name() string                          { return p.name }
func (p *pack) Category() string                      { return p.category }
func (p *pack) Dependencies() []string                { return p.deps }
func (p *pack) Register(vm contract.FunctionVM) error { return registerMap(vm, p.fns) }

// registerMap is a helper that registers a name→function map on a VM.
func registerMap(vm contract.FunctionVM, fns map[string]interface{}) error {
	for name, fn := range fns {
		if err := vm.Set(name, fn); err != nil {
			return fmt.Errorf("register %s: %w", name, err)
		}
	}
	return nil
}

var packRegistry []func(*vmFunc) *pack

// RegisterPack adds a function pack constructor to the registry.
// Called from init() in each pack_*.go file.
func RegisterPack(fn func(*vmFunc) *pack) {
	packRegistry = append(packRegistry, fn)
}

// BuiltinPacks returns all registered function packs.
func BuiltinPacks(vf *vmFunc) []contract.FunctionPack {
	packs := make([]contract.FunctionPack, 0, len(packRegistry))
	for _, fn := range packRegistry {
		packs = append(packs, fn(vf))
	}
	return packs
}

// RegisterAllPacks registers all built-in function packs on the VM.
func RegisterAllPacks(vm *goja.Runtime, vf *vmFunc) error {
	fvm := &gojaVM{vm: vm}
	for _, p := range BuiltinPacks(vf) {
		if err := p.Register(fvm); err != nil {
			return fmt.Errorf("pack %s: %w", p.Name(), err)
		}
	}
	return nil
}
