package functions

func init() { RegisterPack(stringPack) }

func stringPack(vf *vmFunc) *pack {
	return &pack{
		name:     "string",
		category: "text",
		fns: map[string]interface{}{
			FnTrim:           vf.trim,
			FnTrimString:     vf.trimString,
			FnTrimLeft:       vf.trimLeft,
			FnTrimRight:      vf.trimRight,
			FnSplit:          vf.split,
			FnJoin:           vf.join,
			FnReplace:        vf.replace,
			FnContains:       vf.contains,
			FnStartsWith:     vf.startsWith,
			FnEndsWith:       vf.endsWith,
			FnToLowerCase:    vf.toLowerCase,
			FnToUpperCase:    vf.toUpperCase,
			FnMatch:          vf.match,
			FnRegexMatch:     vf.regexMatch,
			FnCutWithDelim:   vf.cutWithDelim,
			FnCut:            vf.cutWithDelim, // alias
			FnCutSpace:       vf.cutSpace,
			FnNormalizePath:  vf.normalizePath,
			FnGetTargetSpace: vf.getTargetSpace,
			FnCleanSub:       vf.cleanSub,
		},
	}
}
