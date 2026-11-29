package product

import (
	"time"

	"github.com/uptrace/bun"
)

const (
	RoleSuperAdmin = "super_admin"
	RoleAdmin      = "admin"
	RoleAnalyst    = "analyst"
	RoleViewer     = "viewer"
)

const (
	UserStatusActive   = "active"
	UserStatusDisabled = "disabled"
)

const (
	APIKeyPermRead = "read"
	APIKeyPermScan = "scan"
	APIKeyPermFull = "full"
)

type User struct {
	bun.BaseModel `bun:"table:users,alias:u"`

	ID                 int64      `bun:"id,pk,autoincrement" json:"id"`
	UUID               string     `bun:"uuid,unique,notnull" json:"uuid"`
	Email              string     `bun:"email,unique,notnull" json:"email"`
	Username           string     `bun:"username,notnull" json:"username"`
	PasswordHash       string     `bun:"password_hash,notnull" json:"-"`
	Role               string     `bun:"role,notnull,default:'analyst'" json:"role"`
	OrgUUID            string     `bun:"org_uuid,notnull" json:"org_uuid"`
	Status             string     `bun:"status,notnull,default:'active'" json:"status"`
	MustChangePassword bool       `bun:"must_change_password,default:false" json:"must_change_password"`
	LastLoginAt        *time.Time `bun:"last_login_at" json:"last_login_at,omitempty"`
	CreatedAt          time.Time  `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
	UpdatedAt          time.Time  `bun:"updated_at,notnull,default:current_timestamp" json:"updated_at"`
}

type APIKey struct {
	bun.BaseModel `bun:"table:api_keys,alias:ak"`

	ID            int64      `bun:"id,pk,autoincrement" json:"id"`
	UUID          string     `bun:"uuid,unique,notnull" json:"uuid"`
	Name          string     `bun:"name,notnull" json:"name"`
	KeyHash       string     `bun:"key_hash,notnull" json:"-"`
	KeyPrefix     string     `bun:"key_prefix,notnull" json:"key_prefix"`
	OrgUUID       string     `bun:"org_uuid,notnull" json:"org_uuid"`
	CreatedByUUID string     `bun:"created_by_uuid,notnull" json:"created_by_uuid"`
	Permission    string     `bun:"permission,notnull,default:'read'" json:"permission"`
	ExpiresAt     *time.Time `bun:"expires_at" json:"expires_at,omitempty"`
	LastUsedAt    *time.Time `bun:"last_used_at" json:"last_used_at,omitempty"`
	IsRevoked     bool       `bun:"is_revoked,default:false" json:"is_revoked"`
	CreatedAt     time.Time  `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
}

type AuditLog struct {
	bun.BaseModel `bun:"table:audit_logs,alias:al"`

	ID           int64     `bun:"id,pk,autoincrement" json:"id"`
	UserUUID     string    `bun:"user_uuid,notnull" json:"user_uuid"`
	UserEmail    string    `bun:"user_email" json:"user_email"`
	UserRole     string    `bun:"user_role" json:"user_role"`
	Action       string    `bun:"action,notnull" json:"action"`
	ResourceType string    `bun:"resource_type" json:"resource_type"`
	ResourceID   string    `bun:"resource_id" json:"resource_id"`
	Details      string    `bun:"details,type:json" json:"details,omitempty"`
	IPAddress    string    `bun:"ip_address" json:"ip_address"`
	Result       string    `bun:"result,notnull,default:'ok'" json:"result"`
	CreatedAt    time.Time `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
}

type PlanConfig struct {
	bun.BaseModel `bun:"table:plan_configs,alias:pc"`

	ID                   int64     `bun:"id,pk,autoincrement" json:"id"`
	OrgUUID              string    `bun:"org_uuid,unique,notnull" json:"org_uuid"`
	PlanName             string    `bun:"plan_name,notnull,default:'starter'" json:"plan_name"`
	MaxDomains           int       `bun:"max_domains,notnull,default:5" json:"max_domains"`
	MaxSubdomains        int       `bun:"max_subdomains,notnull,default:500" json:"max_subdomains"`
	MaxDeepScansPerMonth int       `bun:"max_deep_scans_per_month,notnull,default:50" json:"max_deep_scans_per_month"`
	MaxUsers             int       `bun:"max_users,notnull,default:5" json:"max_users"`
	MaxAPIKeys           int       `bun:"max_api_keys,notnull,default:3" json:"max_api_keys"`
	CurrentPeriodStart   time.Time `bun:"current_period_start,notnull,default:current_timestamp" json:"current_period_start"`
	DeepScansUsed        int       `bun:"deep_scans_used,notnull,default:0" json:"deep_scans_used"`
	CreatedAt            time.Time `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
	UpdatedAt            time.Time `bun:"updated_at,notnull,default:current_timestamp" json:"updated_at"`
}

type Report struct {
	bun.BaseModel `bun:"table:reports,alias:rpt"`

	ID              int64     `bun:"id,pk,autoincrement" json:"id"`
	UUID            string    `bun:"uuid,unique,notnull" json:"uuid"`
	OrgUUID         string    `bun:"org_uuid,notnull" json:"org_uuid"`
	Title           string    `bun:"title,notnull" json:"title"`
	ReportType      string    `bun:"report_type,notnull" json:"report_type"`
	Format          string    `bun:"format,notnull,default:'pdf'" json:"format"`
	Workspace       string    `bun:"workspace" json:"workspace"`
	ScanUUID        string    `bun:"scan_uuid" json:"scan_uuid,omitempty"`
	GeneratedByUUID string    `bun:"generated_by_uuid,notnull" json:"generated_by_uuid"`
	FilePath        string    `bun:"file_path" json:"file_path"`
	SizeBytes       int64     `bun:"size_bytes" json:"size_bytes"`
	CreatedAt       time.Time `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
}
