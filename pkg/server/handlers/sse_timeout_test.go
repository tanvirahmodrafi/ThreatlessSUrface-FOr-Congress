package handlers

import (
	"bufio"
	"context"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/stretchr/testify/require"

	"github.com/ThreatlessHQ/tango/v5/internal/config"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
)

// A log stream must outlive the server's WriteTimeout. fasthttp applies that
// timeout once to the whole response, so before the fix a line published after
// it never reached the client and the UI's live log went quiet for good.
func TestRunLogStreamOutlivesWriteTimeout(t *testing.T) {
	const writeTimeout = 300 * time.Millisecond
	app := fiber.New(fiber.Config{WriteTimeout: writeTimeout, DisableStartupMessage: true})
	app.Get("/runs/:id/logs", StreamRunLogs(&config.Config{}))

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	go func() { _ = app.Listener(ln) }()
	// The stream stays open until its next write fails, so do not wait for it.
	t.Cleanup(func() { _ = app.ShutdownWithTimeout(100 * time.Millisecond) })

	resp, err := http.Get("http://" + ln.Addr().String() + "/runs/run-sse/logs")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	lines := make(chan string, 16)
	go func() {
		sc := bufio.NewScanner(resp.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	waitForLine(t, lines, `"type":"connected"`, 2*time.Second)

	// Publish well after the server's write deadline has passed.
	time.Sleep(3 * writeTimeout)
	GetLogPubSub().Publish("run-sse", LogEvent{Step: "http-probe", Line: "200 https://example.com"})

	waitForLine(t, lines, "200 https://example.com", 2*time.Second)
}

func waitForLine(t *testing.T, lines <-chan string, want string, within time.Duration) {
	t.Helper()
	deadline := time.After(within)
	for {
		select {
		case line, ok := <-lines:
			if !ok {
				t.Fatalf("stream closed before %q arrived", want)
			}
			if strings.Contains(line, want) {
				return
			}
		case <-deadline:
			t.Fatalf("%q did not arrive within %s", want, within)
		}
	}
}

// The notification bell's stream has the same constraint as the run streams:
// an alert published after the server's WriteTimeout must still arrive.
func TestNotificationStreamOutlivesWriteTimeout(t *testing.T) {
	_ = newNotificationsApp(t) // sets up the database the producer writes to

	const writeTimeout = 300 * time.Millisecond
	app := fiber.New(fiber.Config{WriteTimeout: writeTimeout, DisableStartupMessage: true})
	app.Get("/notifications/stream", StreamNotifications(&config.Config{}))

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	go func() { _ = app.Listener(ln) }()
	t.Cleanup(func() { _ = app.ShutdownWithTimeout(100 * time.Millisecond) })

	resp, err := http.Get("http://" + ln.Addr().String() + "/notifications/stream")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	lines := make(chan string, 16)
	go func() {
		sc := bufio.NewScanner(resp.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	waitForLine(t, lines, `"type":"connected"`, 2*time.Second)

	time.Sleep(3 * writeTimeout)
	// An every-org notification, so the unauthenticated test viewer sees it.
	_, _, err = product.Notify(context.Background(), database.GetDB(), product.NotifyInput{
		Kind: product.NotifyKindSystem, Level: product.NotifyLevelInfo, Title: "late alert",
	})
	require.NoError(t, err)

	waitForLine(t, lines, "late alert", 2*time.Second)
}
