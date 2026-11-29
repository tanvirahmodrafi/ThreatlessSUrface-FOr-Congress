package functions

func init() { RegisterPack(resolverPack) }

func resolverPack(vf *vmFunc) *pack {
	return &pack{
		name:     "resolver",
		category: "network",
		fns: map[string]interface{}{
			FnFetchResolvers:       vf.fetchResolvers,
			FnValidateResolvers:    vf.validateResolvers,
			FnEnsureFreshResolvers: vf.ensureFreshResolvers,
		},
	}
}
