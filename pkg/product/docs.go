package product

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/uptrace/bun"
)

// The /docs page is a pitch deck and technical whitepaper served to
// unauthenticated visitors during an admin-controlled window. Content is a
// single JSON document versioned in docs_revisions; visibility lives in a
// one-row docs_settings table.

const (
	DocsSettingsID = 1

	DocsStatusDraft     = "draft"
	DocsStatusPublished = "published"

	DocsGroupPitch     = "pitch"
	DocsGroupTechnical = "technical"

	// Reasons the public page is closed, returned to the client so it can say why.
	DocsReasonDisabled  = "disabled"
	DocsReasonScheduled = "scheduled"
	DocsReasonEnded     = "ended"

	// MaxDocsContentBytes bounds a saved document. Team photos are resized to
	// small JPEG data URLs in the browser, so real documents stay well under it.
	MaxDocsContentBytes = 3 << 20
)

type DocsSettings struct {
	bun.BaseModel `bun:"table:docs_settings,alias:ds"`

	ID             int64      `bun:"id,pk" json:"-"`
	Enabled        bool       `bun:"enabled,notnull,default:false" json:"enabled"`
	StartAt        *time.Time `bun:"start_at" json:"start_at"`
	EndAt          *time.Time `bun:"end_at" json:"end_at"`
	ShowLiveStats  bool       `bun:"show_live_stats,notnull,default:false" json:"show_live_stats"`
	UpdatedByEmail string     `bun:"updated_by_email" json:"updated_by_email"`
	UpdatedAt      time.Time  `bun:"updated_at,notnull,default:current_timestamp" json:"updated_at"`
}

type DocsRevision struct {
	bun.BaseModel `bun:"table:docs_revisions,alias:dr"`

	ID          int64     `bun:"id,pk,autoincrement" json:"id"`
	Version     int       `bun:"version,notnull,default:0" json:"version"`
	Status      string    `bun:"status,notnull" json:"status"`
	Content     string    `bun:"content,type:text,notnull" json:"-"`
	Note        string    `bun:"note" json:"note"`
	AuthorEmail string    `bun:"author_email" json:"author_email"`
	CreatedAt   time.Time `bun:"created_at,notnull,default:current_timestamp" json:"created_at"`
}

// DocsContent is the editable document. Unknown section kinds are kept as-is so
// a frontend plugin can add a kind without a backend change; Data carries its
// kind-specific payload.
type DocsContent struct {
	Product  DocsProduct   `json:"product"`
	Team     DocsTeam      `json:"team"`
	Sections []DocsSection `json:"sections"`
}

type DocsProduct struct {
	Name     string `json:"name"`
	Tagline  string `json:"tagline"`
	Summary  string `json:"summary"`
	CTALabel string `json:"cta_label,omitempty"`
	CTAURL   string `json:"cta_url,omitempty"`
}

type DocsTeam struct {
	Name    string           `json:"name"`
	Members []DocsTeamMember `json:"members"`
}

type DocsTeamMember struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Role  string `json:"role"`
	Email string `json:"email"`
	Photo string `json:"photo,omitempty"`
}

type DocsSection struct {
	ID       string          `json:"id"`
	Group    string          `json:"group"`
	Kind     string          `json:"kind"`
	Title    string          `json:"title"`
	Body     string          `json:"body"`
	Hidden   bool            `json:"hidden,omitempty"`
	Features []DocsFeature   `json:"features,omitempty"`
	Data     json.RawMessage `json:"data,omitempty"`
}

type DocsFeature struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Status      string `json:"status"`
}

var validFeatureStatuses = map[string]bool{"live": true, "beta": true, "upcoming": true, "planned": true}

var docsSectionIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// Photos are either a data URL the editor produced or an https URL. Anything
// else (javascript:, http:, file:) is refused so a saved document cannot
// smuggle a script URL into an <img>.
var docsPhotoPattern = regexp.MustCompile(`^(data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+|https://\S+)$`)

//go:embed docs_default.json
var defaultDocsContent []byte

// DefaultDocsContent returns the document shown before anything is published.
func DefaultDocsContent() DocsContent {
	var c DocsContent
	if err := json.Unmarshal(defaultDocsContent, &c); err != nil {
		panic(fmt.Sprintf("docs_default.json is invalid: %v", err))
	}
	return c
}

// DefaultDocsWindow is June 10 00:00 to June 14 23:59:59 UTC of the next
// window that has not yet closed: this year's, or next year's once it has.
func DefaultDocsWindow(now time.Time) (time.Time, time.Time) {
	now = now.UTC()
	year := now.Year()
	end := time.Date(year, time.June, 14, 23, 59, 59, 0, time.UTC)
	if now.After(end) {
		year++
		end = time.Date(year, time.June, 14, 23, 59, 59, 0, time.UTC)
	}
	return time.Date(year, time.June, 10, 0, 0, 0, 0, time.UTC), end
}

// DefaultDocsSettings is the row seeded on first use: enabled, inside the
// default June window, with live engine counts hidden until an admin opts in.
func DefaultDocsSettings(now time.Time) DocsSettings {
	start, end := DefaultDocsWindow(now)
	return DocsSettings{
		ID:        DocsSettingsID,
		Enabled:   true,
		StartAt:   &start,
		EndAt:     &end,
		UpdatedAt: now,
	}
}

// Availability reports whether the public page is open at now, and if not, why.
// A nil bound leaves that side of the window open.
func (s DocsSettings) Availability(now time.Time) (bool, string) {
	if !s.Enabled {
		return false, DocsReasonDisabled
	}
	if s.StartAt != nil && now.Before(*s.StartAt) {
		return false, DocsReasonScheduled
	}
	if s.EndAt != nil && now.After(*s.EndAt) {
		return false, DocsReasonEnded
	}
	return true, ""
}

// ParseDocsContent decodes and validates a stored or submitted document.
func ParseDocsContent(raw []byte) (DocsContent, error) {
	var c DocsContent
	if len(raw) > MaxDocsContentBytes {
		return c, fmt.Errorf("document is %d bytes, the limit is %d", len(raw), MaxDocsContentBytes)
	}
	if err := json.Unmarshal(raw, &c); err != nil {
		return c, fmt.Errorf("invalid document JSON: %w", err)
	}
	return c, c.Validate()
}

func (c *DocsContent) Validate() error {
	if strings.TrimSpace(c.Product.Name) == "" {
		return fmt.Errorf("product name is required")
	}
	if c.Product.CTAURL != "" && !strings.HasPrefix(c.Product.CTAURL, "https://") && !strings.HasPrefix(c.Product.CTAURL, "/") {
		return fmt.Errorf("call-to-action URL must be https:// or a site path")
	}

	seen := map[string]bool{}
	for i := range c.Team.Members {
		m := &c.Team.Members[i]
		m.Name = strings.TrimSpace(m.Name)
		m.Email = strings.TrimSpace(m.Email)
		if m.Name == "" {
			return fmt.Errorf("team member %d has no name", i+1)
		}
		if m.ID == "" || seen["member:"+m.ID] {
			return fmt.Errorf("team member %q needs a unique id", m.Name)
		}
		seen["member:"+m.ID] = true
		if m.Email != "" && !strings.Contains(m.Email, "@") {
			return fmt.Errorf("team member %q has an invalid email", m.Name)
		}
		if m.Photo != "" && !docsPhotoPattern.MatchString(m.Photo) {
			return fmt.Errorf("team member %q has an unsupported photo; upload a PNG, JPEG or WebP image", m.Name)
		}
	}

	for i := range c.Sections {
		s := &c.Sections[i]
		if !docsSectionIDPattern.MatchString(s.ID) {
			return fmt.Errorf("section %d has an invalid id %q (lowercase letters, digits and dashes)", i+1, s.ID)
		}
		if seen["section:"+s.ID] {
			return fmt.Errorf("section id %q is used twice", s.ID)
		}
		seen["section:"+s.ID] = true
		if s.Group != DocsGroupPitch && s.Group != DocsGroupTechnical {
			return fmt.Errorf("section %q has group %q; use %q or %q", s.ID, s.Group, DocsGroupPitch, DocsGroupTechnical)
		}
		if strings.TrimSpace(s.Title) == "" {
			return fmt.Errorf("section %q needs a title", s.ID)
		}
		if s.Kind == "" {
			s.Kind = "markdown"
		}
		for _, f := range s.Features {
			if !validFeatureStatuses[f.Status] {
				return fmt.Errorf("feature %q in section %q has status %q; use live, beta, upcoming or planned", f.Name, s.ID, f.Status)
			}
		}
	}
	return nil
}
