package product

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNewContinuumClient(t *testing.T) {
	c := NewContinuumClient("http://localhost:9002/", "admin", "pass", "")

	assert.Equal(t, "http://localhost:9002", c.BaseURL, "trailing slash should be trimmed")
	assert.Equal(t, "admin", c.Username)
	assert.Equal(t, "pass", c.Password)
	assert.NotNil(t, c.HTTPClient)
}

func TestNewContinuumClientNoTrailingSlash(t *testing.T) {
	c := NewContinuumClient("http://localhost:9002", "", "", "vgl_testcode")

	assert.Equal(t, "http://localhost:9002", c.BaseURL)
	assert.Equal(t, "vgl_testcode", c.AccessCode)
}

func TestNewContinuumClientAccessCodeAuth(t *testing.T) {
	c := NewContinuumClient("http://localhost:9002", "", "", "vgl_abc123")

	token, err := c.ensureToken(context.Background())
	assert.NoError(t, err)
	assert.Equal(t, "vgl_abc123", token, "access code should be used directly as bearer token")
}
