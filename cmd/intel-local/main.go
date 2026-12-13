// Command intel-local runs only the CVE reader, isolated from product and scan data.
package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/intelligence"
	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/adaptor"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/uptrace/bun"
	"github.com/uptrace/bun/dialect/sqlitedialect"
	"github.com/uptrace/bun/driver/sqliteshim"
)

const origin = intelligence.LocalOrigin

var address = strings.TrimPrefix(origin, "http://")

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	home := os.Getenv("TANGO_INTEL_LOCAL_DIR")
	if home == "" {
		base, err := os.UserCacheDir()
		if err != nil {
			return err
		}
		home = filepath.Join(base, "TangoIntel")
	}
	if err := os.MkdirAll(home, 0700); err != nil {
		return err
	}
	keyPath := filepath.Join(home, "mcp.key")
	if len(os.Args) > 1 && os.Args[1] == "mcp" {
		key, err := os.ReadFile(keyPath)
		if err != nil {
			return err
		}
		server, err := intelligence.LocalMCP(strings.TrimSpace(string(key)))
		if err != nil {
			return err
		}
		return server.Run(context.Background(), &mcp.StdioTransport{})
	}
	dist := os.Getenv("TANGO_INTEL_LOCAL_DIST")
	if dist == "" {
		dist = filepath.Join("Frontend", "dist")
	}
	if _, err := os.Stat(filepath.Join(dist, "index.html")); err != nil {
		return err
	}
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return err
	}
	defer func() {
		if err := listener.Close(); err != nil && !errors.Is(err, net.ErrClosed) {
			log.Printf("Close local listener: %v", err)
		}
	}()
	key, err := readKey(keyPath)
	if err != nil {
		return err
	}
	password, err := os.ReadFile(filepath.Join(home, "neo4j.password"))
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	db, err := sql.Open(sqliteshim.ShimName, filepath.Join(home, "advisories.db"))
	if err != nil {
		return err
	}
	db.SetMaxOpenConns(1)
	store := bun.NewDB(db, sqlitedialect.New())
	defer func() {
		if err := store.Close(); err != nil {
			log.Printf("Close advisory database: %v", err)
		}
	}()
	for _, q := range []string{"PRAGMA busy_timeout=5000", "PRAGMA foreign_keys=ON", "PRAGMA journal_mode=WAL"} {
		if _, err := store.ExecContext(ctx, q); err != nil {
			return err
		}
	}
	if err := intelligence.Migrate(ctx, store); err != nil {
		return err
	}
	service, err := intelligence.NewLocalReader(ctx, store, strings.TrimSpace(string(password)))
	if err != nil {
		return err
	}
	defer service.Close(context.Background())
	app, err := readerApp(service, dist, key)
	if err != nil {
		return err
	}
	done := make(chan struct{})
	go func() { defer close(done); service.Run(ctx) }()
	go func() { <-ctx.Done(); _ = app.ShutdownWithTimeout(10 * time.Second) }()
	log.Printf("Local CVE dashboard %s/alerts and read-only MCP %s/mcp", origin, origin)
	err = app.Listener(listener)
	stop()
	<-done
	return err
}

func readKey(path string) (string, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		key := rand.Text() + rand.Text()
		return key, os.WriteFile(path, []byte(key), 0600)
	}
	if err != nil {
		return "", err
	}
	key := strings.TrimSpace(string(data))
	if len(key) < 32 {
		return "", fmt.Errorf("invalid key file %s", path)
	}
	return key, nil
}

func readerApp(s *intelligence.Service, dist, key string) (*fiber.App, error) {
	server, err := intelligence.LocalMCP(key)
	if err != nil {
		return nil, err
	}
	httpMCP := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	app := fiber.New(fiber.Config{DisableStartupMessage: true, BodyLimit: 64 << 10, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second})
	session := rand.Text()
	valid := func(got, want string) bool { return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1 }
	app.Use(func(c *fiber.Ctx) error {
		if string(c.Request().Host()) != address || (c.Get("Origin") != "" && c.Get("Origin") != origin) {
			return fiber.ErrForbidden
		}
		c.Set("X-Frame-Options", "DENY")
		c.Set("Referrer-Policy", "no-referrer")
		if c.Method() == "GET" && (c.Path() == "/alerts" || strings.HasPrefix(c.Path(), "/alerts/")) {
			c.Cookie(&fiber.Cookie{Name: "intel_reader", Value: session, HTTPOnly: true, SameSite: "Strict", Path: "/tango/api"})
			c.Set("Cache-Control", "no-store")
		}
		return c.Next()
	})
	app.Get("/", func(c *fiber.Ctx) error { return c.Redirect("/alerts") })
	app.Post("/mcp", func(c *fiber.Ctx) error {
		if !valid(c.Get("Authorization"), "Bearer "+key) {
			return fiber.ErrUnauthorized
		}
		return c.Next()
	}, adaptor.HTTPHandler(httpMCP))
	app.Use("/tango/api", func(c *fiber.Ctx) error {
		if valid(c.Get("X-API-Key"), key) && strings.HasPrefix(c.Path(), "/tango/api/product/intelligence/") {
			c.Locals("mcp", true)
		} else if !valid(c.Cookies("intel_reader"), session) || c.Get("Authorization") != "Bearer local-reader" {
			return fiber.ErrUnauthorized
		}
		return c.Next()
	})
	guard := func(scope string) fiber.Handler {
		return func(c *fiber.Ctx) error {
			if scope == "ops" || scope == "private" && c.Locals("mcp") == true {
				return fiber.ErrForbidden
			}
			return c.Next()
		}
	}
	s.Routes(app.Group("/tango/api/product"), guard, func(*fiber.Ctx) intelligence.Account {
		return intelligence.Account{User: "local-reader", Org: "local"}
	}, nil)
	mountUI(app, dist)
	return app, nil
}
