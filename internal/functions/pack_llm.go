//go:build !tango_no_ai

package functions

func init() { RegisterPack(llmPack) }

func llmPack(vf *vmFunc) *pack {
	return &pack{
		name:     "llm",
		category: "ai",
		fns: map[string]interface{}{
			FnLLMInvoke:        vf.llmInvoke,
			FnLLMInvokeCustom:  vf.llmInvokeCustom,
			FnLLMConversations: vf.llmConversations,
		},
	}
}
