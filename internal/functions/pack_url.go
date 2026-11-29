package functions

func init() { RegisterPack(urlPack) }

func urlPack(vf *vmFunc) *pack {
	return &pack{
		name:     "url",
		category: "web",
		fns: map[string]interface{}{
			FnInterestingUrls: vf.interestingUrls,
			FnGetParentURL:    vf.getParentURL,
			FnParseURL:        vf.parseURL,
			FnParseURLFile:    vf.parseURLFile,
			FnQueryReplace:    vf.queryReplace,
			FnPathReplace:     vf.pathReplace,
		},
	}
}
