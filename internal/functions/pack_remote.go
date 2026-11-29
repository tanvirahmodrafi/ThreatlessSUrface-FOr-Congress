//go:build !tango_no_ssh

package functions

func init() { RegisterPack(remotePack) }

func remotePack(vf *vmFunc) *pack {
	return &pack{
		name:     "remote",
		category: "infrastructure",
		fns: map[string]interface{}{
			// Installer
			FnGoGetter:           vf.goGetter,
			FnGoGetterWithSSHKey: vf.goGetterWithSSHKey,
			FnNixInstall:         vf.nixInstall,
			FnFilepathInstaller:  vf.filepathInstaller,
			// SSH
			FnSSHExec:        vf.sshExec,
			FnSSHRsync:       vf.sshRsync,
			FnSyncFromMaster: vf.syncFromMaster,
			FnSyncFromWorker: vf.syncFromWorker,
			FnRsyncToWorker:  vf.rsyncToWorker,
			// Tmux
			FnTmuxRun:     vf.tmuxRun,
			FnTmuxCapture: vf.tmuxCapture,
			FnTmuxSend:    vf.tmuxSend,
			FnTmuxKill:    vf.tmuxKill,
			FnTmuxList:    vf.tmuxList,
		},
	}
}
