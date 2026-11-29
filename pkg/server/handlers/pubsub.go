package handlers

import (
	"encoding/json"
	"fmt"
	"sync"
	"time"
)

// RunEvent represents a real-time event from a workflow run.
type RunEvent struct {
	Type      string      `json:"type"`
	RunUUID   string      `json:"run_uuid"`
	Timestamp string      `json:"timestamp"`
	Data      interface{} `json:"data,omitempty"`
}

// RunPubSub is an in-memory pub/sub for streaming run progress via SSE.
type RunPubSub struct {
	mu          sync.RWMutex
	subscribers map[string][]chan RunEvent
}

var globalPubSub *RunPubSub
var pubSubOnce sync.Once

// GetRunPubSub returns the singleton pub/sub instance.
func GetRunPubSub() *RunPubSub {
	pubSubOnce.Do(func() {
		globalPubSub = &RunPubSub{
			subscribers: make(map[string][]chan RunEvent),
		}
	})
	return globalPubSub
}

const (
	maxSubscribersPerRun = 50
	maxTotalSubscribers  = 1000
)

// Subscribe returns a channel that receives events for the given run.
func (ps *RunPubSub) Subscribe(runUUID string) (chan RunEvent, error) {
	ps.mu.Lock()
	defer ps.mu.Unlock()

	if len(ps.subscribers[runUUID]) >= maxSubscribersPerRun {
		return nil, fmt.Errorf("subscriber limit reached for run %s", runUUID)
	}

	total := 0
	for _, subs := range ps.subscribers {
		total += len(subs)
	}
	if total >= maxTotalSubscribers {
		return nil, fmt.Errorf("global subscriber limit reached")
	}

	ch := make(chan RunEvent, 32)
	ps.subscribers[runUUID] = append(ps.subscribers[runUUID], ch)
	return ch, nil
}

// Unsubscribe removes a subscriber channel and closes it.
func (ps *RunPubSub) Unsubscribe(runUUID string, ch chan RunEvent) {
	ps.mu.Lock()
	defer ps.mu.Unlock()

	subs := ps.subscribers[runUUID]
	for i, sub := range subs {
		if sub == ch {
			ps.subscribers[runUUID] = append(subs[:i], subs[i+1:]...)
			close(ch)
			break
		}
	}
	if len(ps.subscribers[runUUID]) == 0 {
		delete(ps.subscribers, runUUID)
	}
}

// Publish sends an event to all subscribers of a run.
func (ps *RunPubSub) Publish(runUUID string, event RunEvent) {
	ps.mu.RLock()
	defer ps.mu.RUnlock()

	event.RunUUID = runUUID
	event.Timestamp = time.Now().UTC().Format(time.RFC3339)

	for _, ch := range ps.subscribers[runUUID] {
		select {
		case ch <- event:
		default:
		}
	}
}

// ToSSE formats a RunEvent as a Server-Sent Events data line.
func (e RunEvent) ToSSE() []byte {
	data, _ := json.Marshal(e)
	return append([]byte("data: "), append(data, '\n', '\n')...)
}

// LogEvent represents a step log line from a running workflow.
type LogEvent struct {
	Step      string `json:"step"`
	Line      string `json:"line"`
	Stream    string `json:"stream"`
	Timestamp int64  `json:"timestamp"`
}

// ToSSE formats a LogEvent as a Server-Sent Events data line.
func (e LogEvent) ToSSE() []byte {
	data, _ := json.Marshal(e)
	return append([]byte("data: "), append(data, '\n', '\n')...)
}

// LogPubSub is an in-memory pub/sub for streaming step logs via SSE.
type LogPubSub struct {
	mu          sync.RWMutex
	subscribers map[string][]chan LogEvent
}

var globalLogPubSub *LogPubSub
var logPubSubOnce sync.Once

// GetLogPubSub returns the singleton log pub/sub instance.
func GetLogPubSub() *LogPubSub {
	logPubSubOnce.Do(func() {
		globalLogPubSub = &LogPubSub{
			subscribers: make(map[string][]chan LogEvent),
		}
	})
	return globalLogPubSub
}

// Subscribe returns a channel that receives log events for the given run.
func (ps *LogPubSub) Subscribe(runUUID string) (chan LogEvent, error) {
	ps.mu.Lock()
	defer ps.mu.Unlock()

	if len(ps.subscribers[runUUID]) >= maxSubscribersPerRun {
		return nil, fmt.Errorf("log subscriber limit reached for run %s", runUUID)
	}

	total := 0
	for _, subs := range ps.subscribers {
		total += len(subs)
	}
	if total >= maxTotalSubscribers {
		return nil, fmt.Errorf("global log subscriber limit reached")
	}

	ch := make(chan LogEvent, 64)
	ps.subscribers[runUUID] = append(ps.subscribers[runUUID], ch)
	return ch, nil
}

// Unsubscribe removes a log subscriber channel and closes it.
func (ps *LogPubSub) Unsubscribe(runUUID string, ch chan LogEvent) {
	ps.mu.Lock()
	defer ps.mu.Unlock()

	subs := ps.subscribers[runUUID]
	for i, sub := range subs {
		if sub == ch {
			ps.subscribers[runUUID] = append(subs[:i], subs[i+1:]...)
			close(ch)
			break
		}
	}
	if len(ps.subscribers[runUUID]) == 0 {
		delete(ps.subscribers, runUUID)
	}
}

// Publish sends a log event to all subscribers of a run.
func (ps *LogPubSub) Publish(runUUID string, event LogEvent) {
	ps.mu.RLock()
	defer ps.mu.RUnlock()

	for _, ch := range ps.subscribers[runUUID] {
		select {
		case ch <- event:
		default:
		}
	}
}
