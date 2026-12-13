package intelligence

import "testing"

func TestIntelTransition(t *testing.T) {
	cases := []struct {
		old, next string
		live, fix bool
		want      string
	}{
		{"", "PUBLISHED", true, false, "new"},
		{"", "PUBLISHED", false, false, ""},
		{"PUBLISHED", "PUBLISHED", true, false, ""},
		{"PUBLISHED", "PUBLISHED", true, true, "fix"},
		{"PUBLISHED", "REJECTED", true, true, "withdrawn"},
		{"", "RESERVED", true, false, ""},
		{"", "REJECTED", false, false, ""},
		{"REJECTED", "REJECTED", true, false, ""},
		{"", "PUBLISHED", true, true, "new"},
	}
	for _, tc := range cases {
		if got := Transition(tc.old, tc.next, tc.live, tc.fix); got != tc.want {
			t.Errorf("Transition(%q,%q,%t,%t)=%q, want %q", tc.old, tc.next, tc.live, tc.fix, got, tc.want)
		}
	}
}
