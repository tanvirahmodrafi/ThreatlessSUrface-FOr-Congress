package functions

func init() { RegisterPack(dataPack) }

func dataPack(vf *vmFunc) *pack {
	return &pack{
		name:     "data",
		category: "transform",
		fns: map[string]interface{}{
			FnJQ:             vf.jq,
			FnJQFromFile:     vf.jqFromFile,
			FnSaveContent:    vf.saveContent,
			FnJSONLToCSV:     vf.jsonlToCSV,
			FnCSVToJSONL:     vf.csvToJSONL,
			FnJSONLUnique:    vf.jsonlUnique,
			FnJSONLFilter:    vf.jsonlFilter,
			FnJSONLRenameKey: vf.jsonlRenameKey,
			FnSnapshotExport: vf.snapshotExport,
			FnSnapshotImport: vf.snapshotImport,
			FnExtractDiff:    vf.extractDiff,
		},
	}
}
