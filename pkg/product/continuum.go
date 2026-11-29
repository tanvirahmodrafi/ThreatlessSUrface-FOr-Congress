package product

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// ContinuumScanRequest matches Continuum's POST /api/scans/run request shape.
type ContinuumScanRequest struct {
	Targets         []string          `json:"targets"`
	Strategy        string            `json:"strategy,omitempty"`
	Modules         []string          `json:"modules,omitempty"`
	Headers         map[string]string `json:"headers,omitempty"`
	Concurrency     int               `json:"concurrency,omitempty"`
	Timeout         string            `json:"timeout,omitempty"`
	MaxPerHost      int               `json:"max_per_host,omitempty"`
	ScanningProfile string            `json:"scanning_profile,omitempty"`
	Intensity       string            `json:"intensity,omitempty"`
	OutputFormats   []string          `json:"output_formats,omitempty"`
}

// ContinuumScanResponse matches Continuum's POST /api/scans/run response.
type ContinuumScanResponse struct {
	ProjectUUID   string `json:"project_uuid,omitempty"`
	ScanUUID      string `json:"scan_uuid"`
	Status        string `json:"status"`
	Message       string `json:"message,omitempty"`
	RecordsToScan int64  `json:"records_to_scan,omitempty"`
	TargetsCount  int    `json:"targets_count,omitempty"`
	ScanMode      string `json:"scan_mode,omitempty"`
}

// ContinuumScanStatus maps the GET /api/scans/:uuid response (ScanView).
type ContinuumScanStatus struct {
	UUID          string `json:"uuid"`
	Status        string `json:"status"`
	Target        string `json:"target"`
	TotalFindings int64  `json:"total_findings"`
	StartedAt     string `json:"started_at"`
	FinishedAt    string `json:"finished_at,omitempty"`
	DurationMs    int64  `json:"duration_ms"`
	ErrorMessage  string `json:"error_message,omitempty"`
}

// ContinuumFinding maps a finding from GET /api/findings.
type ContinuumFinding struct {
	ID          int64    `json:"id"`
	ScanUUID    string   `json:"scan_uuid,omitempty"`
	URL         string   `json:"url,omitempty"`
	Hostname    string   `json:"hostname,omitempty"`
	ModuleID    string   `json:"module_id"`
	ModuleName  string   `json:"module_name"`
	ModuleType  string   `json:"module_type,omitempty"`
	Description string   `json:"description,omitempty"`
	Severity    string   `json:"severity"`
	Confidence  string   `json:"confidence"`
	Tags        []string `json:"tags,omitempty"`
	Status      string   `json:"status,omitempty"`
	Remediation string   `json:"remediation,omitempty"`
	CWEID       string   `json:"cwe_id,omitempty"`
	CVSSScore   float64  `json:"cvss_score"`
	MatchedAt   []string `json:"matched_at,omitempty"`
	Request     string   `json:"request,omitempty"`
	Response    string   `json:"response,omitempty"`
	FindingHash string   `json:"finding_hash"`
	FoundAt     string   `json:"found_at"`
}

// continuumPaginatedResponse wraps Continuum's paginated list response.
type continuumPaginatedResponse struct {
	Data    json.RawMessage `json:"data"`
	Total   int64           `json:"total"`
	Limit   int             `json:"limit"`
	Offset  int             `json:"offset"`
	HasMore bool            `json:"has_more"`
}

// ContinuumClient communicates with a Continuum server via its REST API.
type ContinuumClient struct {
	BaseURL    string
	Username   string
	Password   string
	AccessCode string
	HTTPClient *http.Client

	mu    sync.Mutex
	token string
}

func NewContinuumClient(baseURL, username, password, accessCode string) *ContinuumClient {
	return &ContinuumClient{
		BaseURL:    strings.TrimRight(baseURL, "/"),
		Username:   username,
		Password:   password,
		AccessCode: accessCode,
		HTTPClient: &http.Client{
			Timeout: 30 * time.Second,
		},
	}
}

// login obtains a JWT from Continuum's /api/auth/login endpoint.
func (c *ContinuumClient) login(ctx context.Context) (string, error) {
	body, err := json.Marshal(map[string]string{
		"username": c.Username,
		"password": c.Password,
	})
	if err != nil {
		return "", fmt.Errorf("continuum: marshal login: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/api/auth/login", bytes.NewReader(body))
	if err != nil {
		return "", fmt.Errorf("continuum: create login request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("continuum: login: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if err := checkResponse(resp); err != nil {
		return "", fmt.Errorf("continuum: login: %w", err)
	}

	var result struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return "", fmt.Errorf("continuum: decode login response: %w", err)
	}
	return result.Token, nil
}

// ensureToken returns a cached JWT or logs in to obtain one.
func (c *ContinuumClient) ensureToken(ctx context.Context) (string, error) {
	if c.AccessCode != "" {
		return c.AccessCode, nil
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if c.token != "" {
		return c.token, nil
	}

	token, err := c.login(ctx)
	if err != nil {
		return "", err
	}
	c.token = token
	return token, nil
}

// clearToken forces a re-login on the next request (used after 401).
func (c *ContinuumClient) clearToken() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.token = ""
}

func (c *ContinuumClient) doRequest(ctx context.Context, method, path string, body []byte) (*http.Response, error) {
	token, err := c.ensureToken(ctx)
	if err != nil {
		return nil, err
	}

	var bodyReader io.Reader
	if body != nil {
		bodyReader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, bodyReader)
	if err != nil {
		return nil, fmt.Errorf("continuum: create request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return nil, err
	}

	if resp.StatusCode == http.StatusUnauthorized && c.Username != "" {
		_ = resp.Body.Close()
		c.clearToken()
		token, err = c.ensureToken(ctx)
		if err != nil {
			return nil, err
		}
		if body != nil {
			bodyReader = bytes.NewReader(body)
		}
		req, err = http.NewRequestWithContext(ctx, method, c.BaseURL+path, bodyReader)
		if err != nil {
			return nil, fmt.Errorf("continuum: create retry request: %w", err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err = c.HTTPClient.Do(req)
		if err != nil {
			return nil, err
		}
	}

	return resp, nil
}

func (c *ContinuumClient) StartScan(ctx context.Context, req ContinuumScanRequest) (*ContinuumScanResponse, error) {
	body, err := json.Marshal(req)
	if err != nil {
		return nil, fmt.Errorf("continuum: marshal scan request: %w", err)
	}

	resp, err := c.doRequest(ctx, http.MethodPost, "/api/scans/run", body)
	if err != nil {
		return nil, fmt.Errorf("continuum: start scan: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if err := checkResponse(resp); err != nil {
		return nil, fmt.Errorf("continuum: start scan: %w", err)
	}

	var result ContinuumScanResponse
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("continuum: decode start-scan response: %w", err)
	}
	return &result, nil
}

func (c *ContinuumClient) GetScanStatus(ctx context.Context, scanUUID string) (*ContinuumScanStatus, error) {
	resp, err := c.doRequest(ctx, http.MethodGet, "/api/scans/"+scanUUID, nil)
	if err != nil {
		return nil, fmt.Errorf("continuum: get scan status: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if err := checkResponse(resp); err != nil {
		return nil, fmt.Errorf("continuum: get scan status: %w", err)
	}

	var result ContinuumScanStatus
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("continuum: decode status response: %w", err)
	}
	return &result, nil
}

func (c *ContinuumClient) GetFindings(ctx context.Context, scanUUID string, limit int) ([]ContinuumFinding, error) {
	if limit <= 0 {
		limit = 500
	}

	var all []ContinuumFinding
	offset := 0

	for {
		path := fmt.Sprintf("/api/findings?scan_uuid=%s&limit=%d&offset=%d", scanUUID, limit, offset)
		resp, err := c.doRequest(ctx, http.MethodGet, path, nil)
		if err != nil {
			return nil, fmt.Errorf("continuum: get findings: %w", err)
		}

		if err := checkResponse(resp); err != nil {
			_ = resp.Body.Close()
			return nil, fmt.Errorf("continuum: get findings: %w", err)
		}

		var page continuumPaginatedResponse
		if err := json.NewDecoder(resp.Body).Decode(&page); err != nil {
			_ = resp.Body.Close()
			return nil, fmt.Errorf("continuum: decode findings response: %w", err)
		}
		_ = resp.Body.Close()

		var findings []ContinuumFinding
		if err := json.Unmarshal(page.Data, &findings); err != nil {
			return nil, fmt.Errorf("continuum: unmarshal findings data: %w", err)
		}

		all = append(all, findings...)

		if !page.HasMore {
			break
		}
		offset += limit
	}

	return all, nil
}

func (c *ContinuumClient) WaitForCompletion(ctx context.Context, scanUUID string, pollInterval time.Duration) (*ContinuumScanStatus, error) {
	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()

	for {
		status, err := c.GetScanStatus(ctx, scanUUID)
		if err != nil {
			return nil, err
		}

		switch status.Status {
		case "completed", "failed", "cancelled":
			return status, nil
		}

		select {
		case <-ctx.Done():
			return status, ctx.Err()
		case <-ticker.C:
		}
	}
}

var (
	continuumClient *ContinuumClient
	continuumMu     sync.Mutex
)

func InitContinuumClient(baseURL, username, password, accessCode string) {
	continuumMu.Lock()
	defer continuumMu.Unlock()
	continuumClient = NewContinuumClient(baseURL, username, password, accessCode)
}

func GetContinuumClient() *ContinuumClient {
	continuumMu.Lock()
	defer continuumMu.Unlock()
	return continuumClient
}

func checkResponse(resp *http.Response) error {
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return nil
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return fmt.Errorf("HTTP %d: %s", resp.StatusCode, string(body))
}
