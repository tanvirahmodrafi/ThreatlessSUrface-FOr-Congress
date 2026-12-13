package intelligence

import (
	"context"
	"database/sql"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/pgdialect"
	"github.com/uptrace/bun/dialect/sqlitedialect"
	"github.com/uptrace/bun/driver/pgdriver"
	"github.com/uptrace/bun/driver/sqliteshim"
)

func testDB(t *testing.T) *bun.DB {
	t.Helper()
	var b *bun.DB
	if dsn := os.Getenv("TANGO_INTEL_TEST_POSTGRES"); dsn != "" {
		db := sql.OpenDB(pgdriver.NewConnector(pgdriver.WithDSN(dsn)))
		db.SetMaxOpenConns(1)
		b = bun.NewDB(db, pgdialect.New())
		schema := "test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
		_, err := b.Exec("CREATE SCHEMA " + schema)
		require.NoError(t, err)
		t.Cleanup(func() {
			defer func() { require.NoError(t, b.Close()) }()
			_, e := b.Exec("DROP SCHEMA " + schema + " CASCADE")
			require.NoError(t, e)
		})
		_, err = b.Exec("SET search_path TO " + schema)
		require.NoError(t, err)
	} else {
		db, err := sql.Open(sqliteshim.ShimName, ":memory:")
		require.NoError(t, err)
		db.SetMaxOpenConns(1)
		b = bun.NewDB(db, sqlitedialect.New())
		t.Cleanup(func() { require.NoError(t, b.Close()) })
		_, err = b.Exec("PRAGMA foreign_keys=ON")
		require.NoError(t, err)
	}
	for range 2 {
		require.NoError(t, Migrate(context.Background(), b))
	}
	return b
}

func TestLeaseAndRollback(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	now := time.Now().Unix()
	for range 2 {
		require.NoError(t, enqueue(ctx, db, "fetch", "key", "payload", now))
	}
	a, err := claim(ctx, db, "fetch", now, 1)
	require.NoError(t, err)
	require.Len(t, a, 1)
	b, err := claim(ctx, db, "fetch", now, 1)
	require.NoError(t, err)
	require.Empty(t, b)
	b, err = claim(ctx, db, "fetch", now+61, 1)
	require.NoError(t, err)
	require.Len(t, b, 1)
	err = db.RunInTx(ctx, nil, func(ctx context.Context, tx bun.Tx) error {
		if err := enqueue(ctx, tx, "graph", "stale", "", now); err != nil {
			return err
		}
		return finish(ctx, tx, a[0], nil)
	})
	require.ErrorIs(t, err, errLease)
	stale, err := claim(ctx, db, "graph", now, 1)
	require.NoError(t, err)
	require.Empty(t, stale)
	require.NoError(t, finish(ctx, db, b[0], nil))
	require.ErrorIs(t, finish(ctx, db, b[0], context.Canceled), errLease)
}
