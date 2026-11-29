package functions

func init() { RegisterPack(unixPack) }

func unixPack(vf *vmFunc) *pack {
	return &pack{
		name:     "unix",
		category: "system",
		fns: map[string]interface{}{
			FnSortUnix:          vf.sortUnix,
			FnWgetUnix:          vf.wgetUnix,
			FnWget:              vf.wget,
			FnGitClone:          vf.gitClone,
			FnGitCloneSubfolder: vf.gitCloneSubfolder,
			FnZipUnix:           vf.zipUnix,
			FnUnzipUnix:         vf.unzipUnix,
			FnTarUnix:           vf.tarUnix,
			FnUntarUnix:         vf.untarUnix,
			FnDiffUnix:          vf.diffUnix,
			FnSedStringReplace:  vf.sedStringReplace,
			FnSedRegexReplace:   vf.sedRegexReplace,
			FnZipDir:            vf.zipDir,
			FnUnzipDir:          vf.unzipDir,
			FnExtractTo:         vf.extractTo,
		},
	}
}
