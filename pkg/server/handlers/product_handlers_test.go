package handlers

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestIsValidEmail(t *testing.T) {
	tests := []struct {
		email string
		valid bool
	}{
		{"user@example.com", true},
		{"user@sub.example.com", true},
		{"a@b.co", true},
		{"user+tag@example.com", true},
		{"", false},
		{"noatsign", false},
		{"@example.com", false},
		{"user@", false},
		{"user@nodot", false},
		{"user@.com", false},
		{"user@example.", false},
		{"x", false},
		{"DROP TABLE", false},
	}

	for _, tt := range tests {
		t.Run(tt.email, func(t *testing.T) {
			assert.Equal(t, tt.valid, isValidEmail(tt.email))
		})
	}
}

func TestValidRoles(t *testing.T) {
	assert.True(t, validRoles["super_admin"])
	assert.True(t, validRoles["admin"])
	assert.True(t, validRoles["analyst"])
	assert.True(t, validRoles["viewer"])
	assert.False(t, validRoles["god_mode"])
	assert.False(t, validRoles[""])
	assert.False(t, validRoles["root"])
}

func TestValidReportTypes(t *testing.T) {
	assert.True(t, validReportTypes["organisation"])
	assert.True(t, validReportTypes["asset"])
	assert.True(t, validReportTypes["assessment"])
	assert.True(t, validReportTypes["executive"])
	assert.False(t, validReportTypes[""])
	assert.False(t, validReportTypes["custom"])
	assert.False(t, validReportTypes["pdf"])
}
