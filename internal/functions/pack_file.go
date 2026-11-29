package functions

func init() { RegisterPack(filePack) }

func filePack(vf *vmFunc) *pack {
	return &pack{
		name:     "file",
		category: "filesystem",
		fns: map[string]interface{}{
			FnFileExists:       vf.fileExists,
			FnFileLength:       vf.fileLength,
			FnDirLength:        vf.dirLength,
			FnFileContains:     vf.fileContains,
			FnRegexExtract:     vf.regexExtract,
			FnReadFile:         vf.readFile,
			FnReadLines:        vf.readLines,
			FnRemoveFile:       vf.removeFile,
			FnRemoveFolder:     vf.removeFolder,
			FnRmRF:             vf.rmRF,
			FnRemoveAllExcept:  vf.removeAllExcept,
			FnCreateFolder:     vf.createFolder,
			FnAppendFile:       vf.appendFile,
			FnMoveFile:         vf.moveFile,
			FnGlob:             vf.glob,
			FnGrepStringToFile: vf.grepStringToFile,
			FnGrepRegexToFile:  vf.grepRegexToFile,
			FnGrepString:       vf.grepString,
			FnGrepRegex:        vf.grepRegex,
			FnRemoveBlankLines: vf.removeBlankLines,
			FnChunkFile:        vf.chunkFile,
			FnCutToFile:        vf.cutToFile,
		},
	}
}
