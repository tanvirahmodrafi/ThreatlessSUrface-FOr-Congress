package product

import (
	"testing"
)

func TestIntelAllowed(t *testing.T) {
	u := &User{UUID: "a", OrgUUID: "x", Status: UserStatusActive, Role: RoleAdmin}
	c := &ProductClaims{UserUUID: "a", OrgUUID: "x", Role: RoleAdmin}
	if !IntelAllowed(u, c, "session", "private") || IntelAllowed(u, c, "session", "ops") {
		t.Fatal("role")
	}
	if IntelAllowed(nil, c, "read", "shared") || IntelAllowed(u, c, "read", "private") {
		t.Fatal("key")
	}
	if !IntelAllowed(u, c, APIKeyPermRead, "shared") {
		t.Fatal("read key denied")
	}
	u.Role, c.Role = RoleSuperAdmin, RoleSuperAdmin
	if !IntelAllowed(u, c, "session", "ops") || IntelAllowed(u, c, APIKeyPermRead, "ops") {
		t.Fatal("operator")
	}
	u.Status = UserStatusDisabled
	if IntelAllowed(u, c, "session", "private") {
		t.Fatal("disabled account")
	}
	u.Status = UserStatusActive
	u.OrgUUID = "y"
	if IntelAllowed(u, c, "session", "private") {
		t.Fatal("tenant")
	}
}
