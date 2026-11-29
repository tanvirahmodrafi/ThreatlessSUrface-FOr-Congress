package functions

func init() { RegisterPack(typesPack) }

func typesPack(vf *vmFunc) *pack {
	return &pack{
		name:     "types",
		category: "detection",
		fns: map[string]interface{}{
			FnGetTypes:       vf.getTypes,
			FnIsFile:         vf.isFile,
			FnIsDir:          vf.isDir,
			FnIsGit:          vf.isGit,
			FnIsURL:          vf.isURLFunc,
			FnIsCompress:     vf.isCompress,
			FnDetectLanguage: vf.detectLanguage,
			FnParseInt:       vf.parseInt,
			FnParseFloat:     vf.parseFloat,
			FnToString:       vf.toString,
			FnToBoolean:      vf.toBoolean,
		},
	}
}
