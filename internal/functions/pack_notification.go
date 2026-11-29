//go:build !tango_no_notification

package functions

func init() { RegisterPack(notificationPack) }

func notificationPack(vf *vmFunc) *pack {
	return &pack{
		name:     "notification",
		category: "messaging",
		fns: map[string]interface{}{
			FnNotifyTelegram:                     vf.notifyTelegram,
			FnSendTelegramFile:                   vf.sendTelegramFile,
			FnNotifyTelegramChannel:              vf.notifyTelegramChannel,
			FnSendTelegramFileChannel:            vf.sendTelegramFileChannel,
			FnNotifyMessageAsFileTelegram:        vf.notifyMessageAsFileTelegram,
			FnNotifyMessageAsFileTelegramChannel: vf.notifyMessageAsFileTelegramChannel,
			FnNotifyWebhook:                      vf.notifyWebhook,
			FnSendWebhookEvent:                   vf.sendWebhookEvent,
			FnGenerateEvent:                      vf.generateEvent,
			FnGenerateEventFromFile:              vf.generateEventFromFile,
		},
	}
}
