package contract

import (
	"context"
	"time"
)

// ProviderType represents the cloud provider type.
type ProviderType string

const (
	ProviderAWS          ProviderType = "aws"
	ProviderGCP          ProviderType = "gcp"
	ProviderDigitalOcean ProviderType = "digitalocean"
	ProviderLinode       ProviderType = "linode"
	ProviderAzure        ProviderType = "azure"
	ProviderHetzner      ProviderType = "hetzner"
)

// ExecutionMode represents the execution mode.
type ExecutionMode string

const (
	ModeVM         ExecutionMode = "vm"
	ModeServerless ExecutionMode = "serverless"
)

// CostEstimate provides cost information for cloud resources.
type CostEstimate struct {
	HourlyCost  float64
	MonthlyCost float64
	Currency    string
	Details     string
}

// CloudProvider manages cloud infrastructure lifecycle.
type CloudProvider interface {
	Validate(ctx context.Context) error
	EstimateCost(mode ExecutionMode, instanceCount int) (*CostEstimate, error)
	CreateInfrastructure(ctx context.Context, opts *CreateOptions) (*Infrastructure, error)
	DestroyInfrastructure(ctx context.Context, infra *Infrastructure) error
	GetStatus(ctx context.Context, infra *Infrastructure) (*InfraStatus, error)
	Type() ProviderType
}

// CreateOptions contains options for creating cloud infrastructure.
type CreateOptions struct {
	Mode          ExecutionMode
	InstanceCount int
	InstanceType  string
	UseSpot       bool
	ImageID       string
	RedisURL      string
	SSHPublicKey  string
	SSHPrivateKey string
	SSHUser       string
	SetupCommands []string
	Tags          map[string]string
	Timeout       time.Duration
	StatePath     string
}

// Infrastructure represents created cloud infrastructure.
type Infrastructure struct {
	ID        string
	Provider  ProviderType
	Resources []Resource
	CreatedAt time.Time
	Status    string
	Metadata  map[string]string
}

// Resource represents a single cloud resource.
type Resource struct {
	ID       string
	Type     string
	Name     string
	PublicIP string
	Status   string
	Metadata map[string]string
}

// InfraStatus represents the current status of infrastructure.
type InfraStatus struct {
	State     string
	Resources []Resource
	Message   string
}
