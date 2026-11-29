package functions

func init() { RegisterPack(httpPack) }

func httpPack(vf *vmFunc) *pack {
	return &pack{
		name:     "http",
		category: "network",
		fns: map[string]interface{}{
			FnHttpRequest: vf.httpRequest,
			FnHttpGet:     vf.httpGet,
			FnHttpPost:    vf.httpPost,
			FnGetIP:       vf.getIP,
		},
	}
}
