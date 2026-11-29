package functions

import (
	"fmt"

	"github.com/dop251/goja"
)

func init() { RegisterPack(utilityPack) }

func utilityPack(vf *vmFunc) *pack {
	return &pack{
		name:     "utility",
		category: "core",
		fns: map[string]interface{}{
			// General utility
			FnLen:            vf.length,
			FnIsEmpty:        vf.isEmpty,
			FnIsNotEmpty:     vf.isNotEmpty,
			FnPrintf:         vf.printf,
			FnCatFile:        vf.catFile,
			FnExit:           vf.exit,
			FnSkip:           vf.skip,
			FnExecCmd:        vf.execCmd,
			FnBash:           vf.bash,
			FnSleep:          vf.sleep,
			FnCommandExists:  vf.commandExists,
			FnPickValid:      vf.pickValid,
			FnRunModule:      vf.runModule,
			FnRunFlow:        vf.runFlow,
			FnRunOnMaster:    vf.runOnMaster,
			FnRunOnWorker:    vf.runOnWorker,
			FnExecPython:     vf.execPython,
			FnExecPythonFile: vf.execPythonFile,
			FnExecTS:         vf.execTypeScript,
			FnExecTSFile:     vf.execTypeScriptFile,
			FnSudoAuth:       vf.sudoAuth,
			FnRunAgent:       vf.runAgent,
			// Logging
			FnLogDebug: vf.logDebug,
			FnLogInfo:  vf.logInfo,
			FnLogWarn:  vf.logWarn,
			FnLogError: vf.logError,
			// Color printing
			FnPrintGreen:  vf.printGreen,
			FnPrintBlue:   vf.printBlue,
			FnPrintYellow: vf.printYellow,
			FnPrintRed:    vf.printRed,
			// Runtime variables
			FnSetVar: vf.setVar,
			FnGetVar: vf.getVar,
			// Generation
			FnRandomString: vf.randomString,
			FnUUID:         vf.uuidFunc,
			// Encoding
			FnBase64Encode: vf.base64Encode,
			FnBase64Decode: vf.base64Decode,
			// Environment
			FnOsGetenv: vf.osGetenv,
			FnOsSetenv: vf.osSetenv,
			// Console (debug helper)
			"console": map[string]interface{}{
				"log": func(call goja.FunctionCall) goja.Value {
					fmt.Println(call.Argument(0).String())
					return goja.Undefined()
				},
			},
		},
	}
}
