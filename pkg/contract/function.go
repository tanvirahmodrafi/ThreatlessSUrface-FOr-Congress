package contract

// FunctionVM wraps the JavaScript runtime for executing utility functions.
type FunctionVM interface {
	Set(name string, fn interface{}) error
	Get(name string) (interface{}, bool)
	RunScript(expr string, ctx map[string]interface{}) (interface{}, error)
}

// FunctionPack is a group of related utility functions that can be registered.
type FunctionPack interface {
	Name() string
	Category() string
	Register(vm FunctionVM) error
	Dependencies() []string
}
