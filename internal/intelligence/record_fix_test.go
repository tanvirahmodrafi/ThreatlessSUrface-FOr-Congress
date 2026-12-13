package intelligence

import (
	"strings"
	"testing"
)

func TestFixRequiresWholeProductName(t *testing.T) {
	id := "CVE-2099-1001"
	raw := []byte(`{"dataVersion":"5.2","cveMetadata":{"cveId":"CVE-2099-1001","state":"PUBLISHED","datePublished":"2026-01-01T00:00:00Z","dateUpdated":"2026-01-02T00:00:00Z"},"containers":{"cna":{"descriptions":[{"lang":"en","value":"Example issue"}],"affected":[{"vendor":"Example","product":"Widget Pro","versions":[{"version":"1","status":"affected"}]}],"solutions":[{"value":"Widget is fixed in version 2.0"}]}}}`)
	r, err := parseRecord(id, raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Fixes) != 0 {
		t.Fatalf("substring match created a fix alert: %#v", r.Fixes)
	}

	positive := strings.Replace(string(raw), "Widget is fixed", "Widget Pro is fixed", 1)
	r, err = parseRecord(id, []byte(positive))
	if err != nil {
		t.Fatal(err)
	}
	if r.Fixes["Example Widget Pro"] == "" {
		t.Fatal("exact product mention with explicit fixed version was not retained")
	}
}
