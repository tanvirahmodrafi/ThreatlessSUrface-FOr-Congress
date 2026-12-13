package intelligence

import (
	"context"
	"errors"
	"time"

	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
	"github.com/uptrace/bun"
)

const LocalOrigin = "http://127.0.0.1:17841"

// The standalone reader has its own database and no product users or mailer.
// Community Edition uses one identity on the dedicated local graph. Never
// substitute this setup for the separate server roles required in FromEnv.
func NewLocalReader(ctx context.Context, db *bun.DB, password string) (*Service, error) {
	if password == "" {
		return nil, errors.New("missing local graph password")
	}
	s, err := configuredSources(db, true)
	if err != nil {
		return nil, err
	}
	driver, err := neo4j.NewDriver("bolt://127.0.0.1:17687", neo4j.BasicAuth("neo4j", password, ""))
	if err != nil {
		return nil, err
	}
	if err = driver.VerifyConnectivity(ctx); err != nil {
		return nil, errors.Join(err, driver.Close(ctx))
	}
	s.Graph = &Graph{reader: driver, writer: driver}
	return s, nil
}

func localDay(now time.Time) int64 {
	now = now.In(time.FixedZone("Asia/Dhaka", 6*3600))
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).Unix()
}
