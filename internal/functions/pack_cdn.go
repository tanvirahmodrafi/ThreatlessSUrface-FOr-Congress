package functions

func init() { RegisterPack(cdnPack) }

func cdnPack(vf *vmFunc) *pack {
	return &pack{
		name:     "cdn",
		category: "storage",
		fns: map[string]interface{}{
			FnCdnUpload:          vf.cdnUpload,
			FnCdnDownload:        vf.cdnDownload,
			FnCdnExists:          vf.cdnExists,
			FnCdnDelete:          vf.cdnDelete,
			FnCdnSyncUpload:      vf.cdnSyncUpload,
			FnCdnSyncDownload:    vf.cdnSyncDownload,
			FnCdnGetPresignedURL: vf.cdnGetPresignedURL,
			FnCdnList:            vf.cdnList,
			FnCdnStat:            vf.cdnStat,
			FnCdnRead:            vf.cdnRead,
			FnCdnLsTree:          vf.cdnLsTree,
		},
	}
}
