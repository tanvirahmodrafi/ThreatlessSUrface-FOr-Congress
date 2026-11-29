package contract

import "context"

// Event represents a system event.
type Event struct {
	Topic   string
	Payload map[string]interface{}
}

// EventHandler handles incoming events.
type EventHandler func(event Event)

// EventBroker manages event publishing and subscription.
type EventBroker interface {
	Publish(ctx context.Context, topic string, payload map[string]interface{}) error
	Subscribe(ctx context.Context, topic string, handler EventHandler) (unsubscribe func(), err error)
	Close() error
}
