package cli

import (
	"context"
	"fmt"
	"time"

	"github.com/ThreatlessHQ/tango/v5/internal/database"
	"github.com/ThreatlessHQ/tango/v5/internal/terminal"
	"github.com/ThreatlessHQ/tango/v5/pkg/product"
	"github.com/google/uuid"
	"github.com/spf13/cobra"
)

var (
	userCreatePassword string
	userCreateRole     string
	userCreateUsername string
	userSeedPassword   string
	userResetPassword  string
)

var userCmd = &cobra.Command{
	Use:     "user",
	Aliases: []string{"users"},
	Short:   "Manage product layer users",
	RunE:    runUserList,
}

var userListCmd = &cobra.Command{
	Use:   "list",
	Short: "List all users",
	RunE:  runUserList,
}

var userCreateCmd = &cobra.Command{
	Use:   "create <email>",
	Short: "Create a new user",
	Args:  cobra.ExactArgs(1),
	RunE:  runUserCreate,
}

var userSeedAdminCmd = &cobra.Command{
	Use:   "seed-admin <email>",
	Short: "Create the initial super_admin user (first-time setup only)",
	Args:  cobra.ExactArgs(1),
	RunE:  runUserSeedAdmin,
}

var userResetPasswordCmd = &cobra.Command{
	Use:   "reset-password <email>",
	Short: "Reset a user's password",
	Args:  cobra.ExactArgs(1),
	RunE:  runUserResetPassword,
}

var userDisableCmd = &cobra.Command{
	Use:   "disable <email>",
	Short: "Disable a user account",
	Args:  cobra.ExactArgs(1),
	RunE:  runUserDisable,
}

var userEnableCmd = &cobra.Command{
	Use:   "enable <email>",
	Short: "Enable a user account",
	Args:  cobra.ExactArgs(1),
	RunE:  runUserEnable,
}

func init() {
	userCreateCmd.Flags().StringVarP(&userCreatePassword, "password", "p", "", "user password (required)")
	userCreateCmd.Flags().StringVarP(&userCreateRole, "role", "r", "analyst", "user role (super_admin, admin, analyst, viewer)")
	userCreateCmd.Flags().StringVarP(&userCreateUsername, "username", "u", "", "display name (defaults to email prefix)")
	_ = userCreateCmd.MarkFlagRequired("password")

	userSeedAdminCmd.Flags().StringVarP(&userSeedPassword, "password", "p", "", "admin password (required)")
	_ = userSeedAdminCmd.MarkFlagRequired("password")

	userResetPasswordCmd.Flags().StringVarP(&userResetPassword, "password", "p", "", "new password (required)")
	_ = userResetPasswordCmd.MarkFlagRequired("password")

	userCmd.AddCommand(userListCmd)
	userCmd.AddCommand(userCreateCmd)
	userCmd.AddCommand(userSeedAdminCmd)
	userCmd.AddCommand(userResetPasswordCmd)
	userCmd.AddCommand(userDisableCmd)
	userCmd.AddCommand(userEnableCmd)
}

func withUserDB(fn func(ctx context.Context) error) error {
	if err := connectDB(); err != nil {
		return err
	}
	defer func() { _ = database.Close() }()

	ctx := context.Background()
	if err := product.MigrateProduct(ctx, database.GetDB()); err != nil {
		return fmt.Errorf("product migration failed: %w", err)
	}

	return fn(ctx)
}

func runUserList(_ *cobra.Command, _ []string) error {
	return withUserDB(func(ctx context.Context) error {
		db := database.GetDB()

		q := db.NewSelect().Model((*product.User)(nil))

		orgUUID, err := resolveOrgUUID(ctx)
		if err != nil {
			return err
		}
		if orgUUID != "" {
			q = q.Where("org_uuid = ?", orgUUID)
		}

		var users []product.User
		if err := q.Order("created_at DESC").Scan(ctx); err != nil {
			return fmt.Errorf("failed to list users: %w", err)
		}

		if globalJSON {
			return outputJSON(map[string]interface{}{"users": users, "total": len(users)})
		}

		printer := terminal.NewPrinter()
		printer.Newline()
		printer.Info("%s user(s)", terminal.BoldCyan(fmt.Sprintf("%d", len(users))))
		printer.Newline()

		const emailW, usernameW, roleW, statusW = 30, 18, 14, 10
		fmt.Printf("  %s  %s  %s  %s  %s\n",
			terminal.Bold(padRight("EMAIL", emailW)),
			terminal.Bold(padRight("USERNAME", usernameW)),
			terminal.Bold(padRight("ROLE", roleW)),
			terminal.Bold(padRight("STATUS", statusW)),
			terminal.Bold("UUID"))

		for _, u := range users {
			statusColor := terminal.Green
			if u.Status == product.UserStatusDisabled {
				statusColor = terminal.Red
			}
			fmt.Printf("  %s  %s  %s  %s  %s\n",
				colorPadRight(u.Email, emailW, terminal.Cyan),
				padRight(u.Username, usernameW),
				padRight(u.Role, roleW),
				colorPadRight(u.Status, statusW, statusColor),
				terminal.Gray(u.UUID))
		}

		printer.Newline()
		return nil
	})
}

func runUserCreate(_ *cobra.Command, args []string) error {
	email := args[0]

	if len(userCreatePassword) < 10 {
		return fmt.Errorf("password must be at least 10 characters")
	}

	return withUserDB(func(ctx context.Context) error {
		db := database.GetDB()

		hash, err := product.HashPassword(userCreatePassword)
		if err != nil {
			return fmt.Errorf("failed to hash password: %w", err)
		}

		username := userCreateUsername
		if username == "" {
			for i, c := range email {
				if c == '@' {
					username = email[:i]
					break
				}
			}
			if username == "" {
				username = email
			}
		}

		orgUUID, err := resolveOrgUUID(ctx)
		if err != nil {
			return err
		}
		if orgUUID == "" {
			orgUUID = database.DefaultOrgUUID
		}

		user := &product.User{
			UUID:               uuid.New().String(),
			Email:              email,
			Username:           username,
			PasswordHash:       hash,
			Role:               userCreateRole,
			OrgUUID:            orgUUID,
			Status:             product.UserStatusActive,
			MustChangePassword: false,
			CreatedAt:          time.Now(),
			UpdatedAt:          time.Now(),
		}

		_, err = db.NewInsert().Model(user).Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to create user (email may already exist): %w", err)
		}

		printer := terminal.NewPrinter()
		printer.Success("User created")
		fmt.Printf("  UUID:     %s\n", user.UUID)
		fmt.Printf("  Email:    %s\n", user.Email)
		fmt.Printf("  Username: %s\n", user.Username)
		fmt.Printf("  Role:     %s\n", user.Role)
		fmt.Printf("  Org:      %s\n", user.OrgUUID)

		return nil
	})
}

func runUserSeedAdmin(_ *cobra.Command, args []string) error {
	email := args[0]

	if len(userSeedPassword) < 10 {
		return fmt.Errorf("password must be at least 10 characters")
	}

	return withUserDB(func(ctx context.Context) error {
		db := database.GetDB()

		exists, err := db.NewSelect().Model((*product.User)(nil)).
			Where("role = ?", product.RoleSuperAdmin).
			Exists(ctx)
		if err != nil {
			return fmt.Errorf("failed to check existing admins: %w", err)
		}
		if exists {
			return fmt.Errorf("a super_admin already exists; use 'tango user create' instead")
		}

		hash, err := product.HashPassword(userSeedPassword)
		if err != nil {
			return fmt.Errorf("failed to hash password: %w", err)
		}

		username := email
		for i, c := range email {
			if c == '@' {
				username = email[:i]
				break
			}
		}

		user := &product.User{
			UUID:               uuid.New().String(),
			Email:              email,
			Username:           username,
			PasswordHash:       hash,
			Role:               product.RoleSuperAdmin,
			OrgUUID:            database.DefaultOrgUUID,
			Status:             product.UserStatusActive,
			MustChangePassword: true,
			CreatedAt:          time.Now(),
			UpdatedAt:          time.Now(),
		}

		_, err = db.NewInsert().Model(user).Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to create admin: %w", err)
		}

		printer := terminal.NewPrinter()
		printer.Success("Super admin created (password change required on first login)")
		fmt.Printf("  UUID:  %s\n", user.UUID)
		fmt.Printf("  Email: %s\n", user.Email)
		fmt.Printf("  Role:  %s\n", user.Role)

		return nil
	})
}

func runUserResetPassword(_ *cobra.Command, args []string) error {
	email := args[0]

	if len(userResetPassword) < 10 {
		return fmt.Errorf("password must be at least 10 characters")
	}

	return withUserDB(func(ctx context.Context) error {
		db := database.GetDB()

		var user product.User
		err := db.NewSelect().Model(&user).Where("email = ?", email).Scan(ctx)
		if err != nil {
			return fmt.Errorf("user not found: %s", email)
		}

		hash, err := product.HashPassword(userResetPassword)
		if err != nil {
			return fmt.Errorf("failed to hash password: %w", err)
		}

		user.PasswordHash = hash
		user.MustChangePassword = true
		user.UpdatedAt = time.Now()
		_, err = db.NewUpdate().Model(&user).
			Column("password_hash", "must_change_password", "updated_at").
			WherePK().
			Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to reset password: %w", err)
		}

		printer := terminal.NewPrinter()
		printer.Success("Password reset for %s (change required on next login)", email)
		return nil
	})
}

func runUserDisable(_ *cobra.Command, args []string) error {
	return setUserStatus(args[0], product.UserStatusDisabled)
}

func runUserEnable(_ *cobra.Command, args []string) error {
	return setUserStatus(args[0], product.UserStatusActive)
}

func setUserStatus(email, status string) error {
	return withUserDB(func(ctx context.Context) error {
		db := database.GetDB()

		var user product.User
		err := db.NewSelect().Model(&user).Where("email = ?", email).Scan(ctx)
		if err != nil {
			return fmt.Errorf("user not found: %s", email)
		}

		user.Status = status
		user.UpdatedAt = time.Now()
		_, err = db.NewUpdate().Model(&user).
			Column("status", "updated_at").
			WherePK().
			Exec(ctx)
		if err != nil {
			return fmt.Errorf("failed to update user status: %w", err)
		}

		printer := terminal.NewPrinter()
		printer.Success("User %s is now %s", email, status)
		return nil
	})
}
