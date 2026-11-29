package database

import (
	"strings"
	"testing"
)

func TestValidatePostgresDSN(t *testing.T) {
	tests := []struct {
		name    string
		dsn     string
		wantErr string
	}{
		{"valid", "postgres://tango:secret@db:5432/tango?sslmode=disable", ""},
		{"postgresql scheme", "postgresql://tango:secret@db:5432/tango", ""},
		{"encoded password", "postgres://tango:p%40ss%2Fw@db:5432/tango", ""},
		{"no user", "postgres://db:5432/tango", "no user"},
		{"slash in password", "postgres://tango:pa/ss@db:5432/tango", "percent-encode"},
		{"placeholder", "CHANGE_ME", "scheme"},
		{"no host", "postgres://tango:secret@/tango", "no host"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validatePostgresDSN(tt.dsn)
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Fatalf("want error containing %q, got %v", tt.wantErr, err)
			}
			if strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), "pa/ss") {
				t.Fatalf("error leaks the password: %v", err)
			}
		})
	}
}
