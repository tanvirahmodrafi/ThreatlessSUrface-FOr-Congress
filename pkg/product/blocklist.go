package product

import (
	"sync"
	"time"
)

var tokenBlocklist = &blocklist{entries: make(map[string]time.Time)}

type blocklist struct {
	mu      sync.RWMutex
	entries map[string]time.Time
}

func (b *blocklist) Add(jti string, expiresAt time.Time) {
	b.mu.Lock()
	b.entries[jti] = expiresAt
	b.mu.Unlock()
}

func (b *blocklist) Contains(jti string) bool {
	if jti == "" {
		return false
	}
	b.mu.RLock()
	_, ok := b.entries[jti]
	b.mu.RUnlock()
	return ok
}

func (b *blocklist) Prune() {
	now := time.Now()
	b.mu.Lock()
	for jti, exp := range b.entries {
		if now.After(exp) {
			delete(b.entries, jti)
		}
	}
	b.mu.Unlock()
}

func init() {
	go func() {
		for {
			time.Sleep(10 * time.Minute)
			tokenBlocklist.Prune()
		}
	}()
}

func RevokeToken(jti string, expiresAt time.Time) {
	tokenBlocklist.Add(jti, expiresAt)
}

func IsTokenRevoked(jti string) bool {
	return tokenBlocklist.Contains(jti)
}
