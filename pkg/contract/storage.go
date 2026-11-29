package contract

import (
	"context"
	"io"
	"time"
)

// StorageBackend provides object storage operations (CDN, S3, etc.).
type StorageBackend interface {
	Upload(ctx context.Context, key string, reader io.Reader, contentType string) error
	Download(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
	Exists(ctx context.Context, key string) (bool, error)
	List(ctx context.Context, prefix string) ([]string, error)
	PresignedURL(ctx context.Context, key string, expiry time.Duration) (string, error)
}
