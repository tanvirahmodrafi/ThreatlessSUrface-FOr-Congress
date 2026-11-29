package product

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDefaultDocsWindow(t *testing.T) {
	// Before this year's window closes: this year's June 10-14.
	start, end := DefaultDocsWindow(time.Date(2027, time.March, 1, 0, 0, 0, 0, time.UTC))
	assert.Equal(t, time.Date(2027, time.June, 10, 0, 0, 0, 0, time.UTC), start)
	assert.Equal(t, time.Date(2027, time.June, 14, 23, 59, 59, 0, time.UTC), end)

	// Inside the window still counts as this year.
	start, _ = DefaultDocsWindow(time.Date(2027, time.June, 12, 9, 0, 0, 0, time.UTC))
	assert.Equal(t, 2027, start.Year())

	// After it closes: next year's.
	start, end = DefaultDocsWindow(time.Date(2026, time.November, 19, 0, 0, 0, 0, time.UTC))
	assert.Equal(t, time.Date(2027, time.June, 10, 0, 0, 0, 0, time.UTC), start)
	assert.Equal(t, time.Date(2027, time.June, 14, 23, 59, 59, 0, time.UTC), end)
}

func TestDocsAvailability(t *testing.T) {
	start := time.Date(2027, time.June, 10, 0, 0, 0, 0, time.UTC)
	end := time.Date(2027, time.June, 14, 23, 59, 59, 0, time.UTC)
	s := DocsSettings{Enabled: true, StartAt: &start, EndAt: &end}

	tests := []struct {
		name   string
		s      DocsSettings
		now    time.Time
		ok     bool
		reason string
	}{
		{"before window", s, start.Add(-time.Second), false, DocsReasonScheduled},
		{"at start", s, start, true, ""},
		{"inside", s, start.Add(48 * time.Hour), true, ""},
		{"at end", s, end, true, ""},
		{"after window", s, end.Add(time.Second), false, DocsReasonEnded},
		{"disabled inside window", DocsSettings{StartAt: &start, EndAt: &end}, start.Add(time.Hour), false, DocsReasonDisabled},
		{"enabled, no window", DocsSettings{Enabled: true}, end.Add(1000 * time.Hour), true, ""},
		{"open-ended start", DocsSettings{Enabled: true, EndAt: &end}, start.Add(-1000 * time.Hour), true, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ok, reason := tt.s.Availability(tt.now)
			assert.Equal(t, tt.ok, ok)
			assert.Equal(t, tt.reason, reason)
		})
	}
}

func TestDefaultDocsContentIsValid(t *testing.T) {
	c := DefaultDocsContent()
	require.NoError(t, c.Validate())
	assert.NotEmpty(t, c.Sections)

	groups := map[string]int{}
	for _, s := range c.Sections {
		groups[s.Group]++
	}
	assert.Positive(t, groups[DocsGroupPitch])
	assert.Positive(t, groups[DocsGroupTechnical])
}

func TestParseDocsContentRejects(t *testing.T) {
	valid := func() DocsContent {
		return DocsContent{
			Product:  DocsProduct{Name: "X"},
			Team:     DocsTeam{Members: []DocsTeamMember{{ID: "a", Name: "Ada", Email: "ada@example.com"}}},
			Sections: []DocsSection{{ID: "problem", Group: DocsGroupPitch, Title: "Problem"}},
		}
	}
	encode := func(c DocsContent) []byte {
		b, _ := json.Marshal(c)
		return b
	}

	got, err := ParseDocsContent(encode(valid()))
	require.NoError(t, err)
	assert.Equal(t, "markdown", got.Sections[0].Kind, "an empty kind defaults to markdown")

	cases := map[string]func(*DocsContent){
		"no product name":     func(c *DocsContent) { c.Product.Name = " " },
		"javascript photo":    func(c *DocsContent) { c.Team.Members[0].Photo = "javascript:alert(1)" },
		"http photo":          func(c *DocsContent) { c.Team.Members[0].Photo = "http://example.com/a.png" },
		"svg data photo":      func(c *DocsContent) { c.Team.Members[0].Photo = "data:image/svg+xml;base64,PHN2Zz4=" },
		"duplicate member id": func(c *DocsContent) { c.Team.Members = append(c.Team.Members, DocsTeamMember{ID: "a", Name: "Bob"}) },
		"bad email":           func(c *DocsContent) { c.Team.Members[0].Email = "nope" },
		"bad section id":      func(c *DocsContent) { c.Sections[0].ID = "Has Spaces" },
		"duplicate section":   func(c *DocsContent) { c.Sections = append(c.Sections, c.Sections[0]) },
		"bad group":           func(c *DocsContent) { c.Sections[0].Group = "other" },
		"bad feature status":  func(c *DocsContent) { c.Sections[0].Features = []DocsFeature{{Name: "f", Status: "done"}} },
		"javascript cta":      func(c *DocsContent) { c.Product.CTAURL = "javascript:alert(1)" },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			c := valid()
			mutate(&c)
			_, err := ParseDocsContent(encode(c))
			assert.Error(t, err)
		})
	}

	ok := valid()
	ok.Team.Members[0].Photo = "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
	_, err = ParseDocsContent(encode(ok))
	assert.NoError(t, err)
}
