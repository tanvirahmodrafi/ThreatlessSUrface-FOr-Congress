package functions

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/ThreatlessHQ/tango/v5/internal/crypto"
	"github.com/ThreatlessHQ/tango/v5/internal/database"
)

type AuthContext struct {
	ProfileName string            `json:"profile_name"`
	AuthType    string            `json:"auth_type"`
	Credentials map[string]string `json:"credentials"`
}

func GetAuthContext(profileName string, encryptionSecret string) (*AuthContext, error) {
	db := database.GetDB()
	if db == nil {
		return nil, fmt.Errorf("database not available")
	}

	var profile database.AuthProfile
	err := db.NewSelect().
		Model(&profile).
		Where("name = ?", profileName).
		Where("is_enabled = ?", true).
		Limit(1).
		Scan(context.Background())
	if err != nil {
		return nil, fmt.Errorf("auth profile %q not found: %w", profileName, err)
	}

	return decryptProfile(&profile, encryptionSecret)
}

func GetAuthContextForDomain(domain string, encryptionSecret string) (*AuthContext, error) {
	db := database.GetDB()
	if db == nil {
		return nil, fmt.Errorf("database not available")
	}

	var profiles []database.AuthProfile
	err := db.NewSelect().
		Model(&profiles).
		Where("is_enabled = ?", true).
		Scan(context.Background())
	if err != nil {
		return nil, fmt.Errorf("failed to query auth profiles: %w", err)
	}

	domainLower := strings.ToLower(domain)
	for i := range profiles {
		for _, td := range profiles[i].TargetDomains {
			if matchesDomain(domainLower, strings.ToLower(td)) {
				return decryptProfile(&profiles[i], encryptionSecret)
			}
		}
	}

	return nil, fmt.Errorf("no auth profile found for domain %q", domain)
}

func decryptProfile(profile *database.AuthProfile, secret string) (*AuthContext, error) {
	key := crypto.DeriveKey(secret)
	plaintext, err := crypto.Decrypt(profile.EncryptedData, key)
	if err != nil {
		return nil, fmt.Errorf("failed to decrypt credentials: %w", err)
	}

	var creds map[string]string
	if err := json.Unmarshal(plaintext, &creds); err != nil {
		return nil, fmt.Errorf("failed to parse credentials: %w", err)
	}

	return &AuthContext{
		ProfileName: profile.Name,
		AuthType:    profile.AuthType,
		Credentials: creds,
	}, nil
}

func matchesDomain(target, pattern string) bool {
	if target == pattern {
		return true
	}
	if strings.HasPrefix(pattern, "*.") {
		suffix := pattern[1:]
		return strings.HasSuffix(target, suffix)
	}
	return false
}
