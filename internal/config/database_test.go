package config

import (
	"net/url"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDatabaseURL_ImpliesPostgres(t *testing.T) {
	cfg := DefaultConfig()
	require.True(t, cfg.IsSQLite(), "default engine stays SQLite")

	cfg.Database.URL = "postgres://u:p@db:5432/tango?sslmode=require"
	assert.True(t, cfg.IsPostgres())
	assert.False(t, cfg.IsSQLite(), "a URL wins over db_engine: sqlite")
	assert.Equal(t, cfg.Database.URL, cfg.GetDSN())
}

func TestDatabaseURL_FromEnv(t *testing.T) {
	t.Setenv("TANGO_DATABASE_URL", "postgres://u:p@db:5432/tango")

	cfg := DefaultConfig()
	ApplyEnvOverrides(cfg)

	assert.True(t, cfg.IsPostgres())
	assert.Equal(t, "postgres://u:p@db:5432/tango", cfg.GetDSN())
}

func TestGetDSN_EscapesCredentials(t *testing.T) {
	cfg := DefaultConfig()
	cfg.Database.DBEngine = "postgresql"
	cfg.Database.Username = "tango"
	cfg.Database.Password = "p@ss:w/rd"
	cfg.Database.Host = "db"
	cfg.Database.Port = 5432
	cfg.Database.DBName = "tango"

	u, err := url.Parse(cfg.GetDSN())
	require.NoError(t, err)
	pw, _ := u.User.Password()
	assert.Equal(t, "p@ss:w/rd", pw)
	assert.Equal(t, "db:5432", u.Host)
	assert.Equal(t, "/tango", u.Path)
	assert.Equal(t, "disable", u.Query().Get("sslmode"))
}

func TestDatabaseDisplay_HidesPassword(t *testing.T) {
	cfg := DefaultConfig()
	cfg.Database.URL = "postgres://tango:topsecret@db.internal:5432/tango"

	display := cfg.DatabaseDisplay()
	assert.Equal(t, "PostgreSQL @ db.internal:5432/tango", display)
	assert.NotContains(t, display, "topsecret")
}

func TestGetDSN_StripsQuotesAndWhitespace(t *testing.T) {
	const want = "postgresql://u:p@db:5432/tango"
	for _, raw := range []string{
		want,
		"  " + want + "\n",
		`"` + want + `"`,
		`'` + want + `'`,
		` "` + want + `" `,
	} {
		cfg := DefaultConfig()
		cfg.Database.URL = raw
		assert.Equal(t, want, cfg.GetDSN(), "raw %q", raw)
	}

	// A lone or mismatched quote is left for the URL validation to reject
	cfg := DefaultConfig()
	cfg.Database.URL = `"` + want
	assert.Equal(t, `"`+want, cfg.GetDSN())
}
