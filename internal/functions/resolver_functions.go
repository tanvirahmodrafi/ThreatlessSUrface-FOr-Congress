package functions

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/logger"
	"github.com/dop251/goja"
	"go.uber.org/zap"
)

const (
	defaultResolverURL        = "https://raw.githubusercontent.com/0xAb1d/TrueResolvers/main/resolvers.txt"
	defaultTrustedResolverURL = "https://raw.githubusercontent.com/0xAb1d/TrueResolvers/main/resolvers-trusted.txt"
	resolverMaxAge            = 6 * time.Hour
	resolverValidateTimeout   = 3 * time.Second
	resolverValidateDomain    = "google.com"
	resolverValidateWorkers   = 50
)

func (vf *vmFunc) fetchResolvers(call goja.FunctionCall) goja.Value {
	url := call.Argument(0).String()
	outputPath := call.Argument(1).String()

	if url == "" {
		url = defaultResolverURL
	}
	if outputPath == "" {
		logger.Get().Warn("fetch_resolvers: output path is required")
		return vf.vm.ToValue(false)
	}

	outputPath = expandResolverPath(outputPath)

	if err := os.MkdirAll(filepath.Dir(outputPath), 0755); err != nil {
		logger.Get().Warn("fetch_resolvers: failed to create directory", zap.Error(err))
		return vf.vm.ToValue(false)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		logger.Get().Warn("fetch_resolvers: invalid URL", zap.Error(err))
		return vf.vm.ToValue(false)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		logger.Get().Warn("fetch_resolvers: download failed", zap.Error(err))
		return vf.vm.ToValue(false)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		logger.Get().Warn("fetch_resolvers: bad status", zap.Int("status", resp.StatusCode), zap.String("url", url))
		return vf.vm.ToValue(false)
	}

	f, err := os.Create(outputPath)
	if err != nil {
		logger.Get().Warn("fetch_resolvers: failed to create file", zap.Error(err))
		return vf.vm.ToValue(false)
	}
	defer func() { _ = f.Close() }()

	n, err := io.Copy(f, resp.Body)
	if err != nil {
		logger.Get().Warn("fetch_resolvers: write failed", zap.Error(err))
		return vf.vm.ToValue(false)
	}

	lines := countResolverLines(outputPath)
	logger.Get().Info("fetch_resolvers: downloaded resolvers",
		zap.Int("count", lines), zap.Int64("bytes", n), zap.String("path", outputPath))
	return vf.vm.ToValue(true)
}

func (vf *vmFunc) validateResolvers(call goja.FunctionCall) goja.Value {
	inputPath := call.Argument(0).String()
	outputPath := call.Argument(1).String()

	if inputPath == "" || outputPath == "" {
		logger.Get().Warn("validate_resolvers: input and output paths are required")
		return vf.vm.ToValue(0)
	}

	inputPath = expandResolverPath(inputPath)
	outputPath = expandResolverPath(outputPath)

	resolvers := readResolverLines(inputPath)
	if len(resolvers) == 0 {
		logger.Get().Warn("validate_resolvers: no resolvers found", zap.String("path", inputPath))
		return vf.vm.ToValue(0)
	}

	var alive []string
	var mu sync.Mutex
	var tested int64

	sem := make(chan struct{}, resolverValidateWorkers)
	var wg sync.WaitGroup

	for _, ip := range resolvers {
		wg.Add(1)
		sem <- struct{}{}
		go func(resolver string) {
			defer wg.Done()
			defer func() { <-sem }()

			if testResolver(resolver) {
				mu.Lock()
				alive = append(alive, resolver)
				mu.Unlock()
			}
			atomic.AddInt64(&tested, 1)
		}(ip)
	}

	wg.Wait()

	if err := os.MkdirAll(filepath.Dir(outputPath), 0755); err != nil {
		logger.Get().Warn("validate_resolvers: failed to create directory", zap.Error(err))
		return vf.vm.ToValue(0)
	}

	f, err := os.Create(outputPath)
	if err != nil {
		logger.Get().Warn("validate_resolvers: failed to create output", zap.Error(err))
		return vf.vm.ToValue(0)
	}
	defer func() { _ = f.Close() }()

	for _, ip := range alive {
		_, _ = fmt.Fprintln(f, ip)
	}

	logger.Get().Info("validate_resolvers: validation complete",
		zap.Int("alive", len(alive)), zap.Int("total", len(resolvers)), zap.Int64("tested", tested))
	return vf.vm.ToValue(len(alive))
}

func (vf *vmFunc) ensureFreshResolvers(call goja.FunctionCall) goja.Value {
	resolversPath := call.Argument(0).String()
	trustedPath := call.Argument(1).String()

	if resolversPath == "" || resolversPath == "undefined" {
		v := vf.vm.Get("Data")
		if v != nil && !goja.IsUndefined(v) {
			resolversPath = v.String() + "/mics/resolvers.txt"
		}
	}
	if trustedPath == "" || trustedPath == "undefined" {
		v := vf.vm.Get("Data")
		if v != nil && !goja.IsUndefined(v) {
			trustedPath = v.String() + "/mics/trusted-resolvers.txt"
		}
	}

	resolversPath = expandResolverPath(resolversPath)
	trustedPath = expandResolverPath(trustedPath)

	resolversStale := isResolverFileStale(resolversPath, resolverMaxAge)
	trustedStale := isResolverFileStale(trustedPath, resolverMaxAge)

	if !resolversStale && !trustedStale {
		lines := countResolverLines(resolversPath)
		logger.Get().Info("ensure_fresh_resolvers: resolvers are fresh",
			zap.Int("count", lines), zap.String("age", resolverFileAge(resolversPath)))
		return vf.vm.ToValue(lines)
	}

	logger.Get().Info("ensure_fresh_resolvers: resolvers are stale, fetching fresh lists from TrueResolvers")

	if resolversStale {
		tmpPath := resolversPath + ".tmp"
		fetchResult := vf.fetchResolvers(goja.FunctionCall{
			Arguments: []goja.Value{
				vf.vm.ToValue(defaultResolverURL),
				vf.vm.ToValue(tmpPath),
			},
		})

		if fetchResult.ToBoolean() {
			validCount := vf.validateResolvers(goja.FunctionCall{
				Arguments: []goja.Value{
					vf.vm.ToValue(tmpPath),
					vf.vm.ToValue(resolversPath),
				},
			})
			_ = os.Remove(tmpPath)

			if validCount.ToInteger() == 0 {
				logger.Get().Warn("ensure_fresh_resolvers: validation returned 0 alive, keeping existing file")
			}
		} else {
			_ = os.Remove(tmpPath)
			logger.Get().Warn("ensure_fresh_resolvers: fetch failed, keeping existing resolvers")
		}
	}

	if trustedStale {
		tmpTrusted := trustedPath + ".tmp"
		fetchResult := vf.fetchResolvers(goja.FunctionCall{
			Arguments: []goja.Value{
				vf.vm.ToValue(defaultTrustedResolverURL),
				vf.vm.ToValue(tmpTrusted),
			},
		})

		if fetchResult.ToBoolean() {
			if err := os.Rename(tmpTrusted, trustedPath); err != nil {
				logger.Get().Warn("ensure_fresh_resolvers: failed to move trusted resolvers", zap.Error(err))
			}
		} else {
			logger.Get().Warn("ensure_fresh_resolvers: trusted fetch failed, keeping existing file")
		}
		_ = os.Remove(tmpTrusted)
	}

	return vf.vm.ToValue(countResolverLines(resolversPath))
}

func testResolver(ip string) bool {
	resolver := &net.Resolver{
		PreferGo: true,
		Dial: func(ctx context.Context, network, address string) (net.Conn, error) {
			d := net.Dialer{Timeout: resolverValidateTimeout}
			return d.DialContext(ctx, "udp", ip+":53")
		},
	}

	ctx, cancel := context.WithTimeout(context.Background(), resolverValidateTimeout)
	defer cancel()

	addrs, err := resolver.LookupHost(ctx, resolverValidateDomain)
	return err == nil && len(addrs) > 0
}

func isResolverFileStale(path string, maxAge time.Duration) bool {
	info, err := os.Stat(path)
	if err != nil {
		return true
	}
	return time.Since(info.ModTime()) > maxAge
}

func resolverFileAge(path string) string {
	info, err := os.Stat(path)
	if err != nil {
		return "unknown"
	}
	age := time.Since(info.ModTime())
	if age < time.Minute {
		return "just now"
	}
	if age < time.Hour {
		return fmt.Sprintf("%dm ago", int(age.Minutes()))
	}
	return fmt.Sprintf("%dh ago", int(age.Hours()))
}

func readResolverLines(path string) []string {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer func() { _ = f.Close() }()

	var lines []string
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line != "" && !strings.HasPrefix(line, "#") {
			lines = append(lines, line)
		}
	}
	return lines
}

func countResolverLines(path string) int {
	return len(readResolverLines(path))
}

func expandResolverPath(path string) string {
	if strings.HasPrefix(path, "~/") {
		home, _ := os.UserHomeDir()
		path = filepath.Join(home, path[2:])
	}
	return os.ExpandEnv(path)
}
