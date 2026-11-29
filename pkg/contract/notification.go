package contract

import "context"

// NotificationType represents the type of notification channel.
type NotificationType string

const (
	NotifySlack    NotificationType = "slack"
	NotifyDiscord  NotificationType = "discord"
	NotifyTelegram NotificationType = "telegram"
	NotifyWebhook  NotificationType = "webhook"
	NotifyEmail    NotificationType = "email"
)

// NotificationChannel sends notifications through a specific channel.
type NotificationChannel interface {
	Send(ctx context.Context, message string, opts map[string]string) error
	Type() NotificationType
	Validate() error
}
