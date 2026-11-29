package functions

func init() { RegisterPack(markdownPack) }

func markdownPack(vf *vmFunc) *pack {
	return &pack{
		name:     "markdown",
		category: "reporting",
		fns: map[string]interface{}{
			FnRenderMarkdownFromFile: vf.renderMarkdownFromFile,
			FnPrintMarkdownFromFile:  vf.printMarkdownFromFile,
			FnConvertJSONLToMarkdown: vf.convertJSONLToMarkdown,
			FnConvertCSVToMarkdown:   vf.convertCSVToMarkdown,
			FnRenderMarkdownReport:   vf.renderMarkdownReport,
			FnGenerateSecurityReport: vf.generateSecurityReport,
		},
	}
}
