package core

// Project metadata constants
const (
	// VERSION of this project
	VERSION = "v5.5.5"
	// DESC description of the tool
	DESC = "A Modern Orchestration Engine for Security"
	// BINARY name of tango
	BINARY = "tango"
	// SNAPSHOT binary name of tango
	SNAPSHOT = "tango"
	// AUTHOR of this
	AUTHOR = "Abid Ahmad (@0xAb1d)"
	// DOCS private document
	DOCS = "https://docs.tango.dev"
	// DOCS private document
	LICENSE = "open-source"
	// REPO_URL private document
	REPO_URL = "https://github.com/ThreatlessHQ/tango"
	// DefaultUA is the default User-Agent for HTTP clients
	DefaultUA = "Mozilla/5.0 (compatible; Tango/" + VERSION + "; +" + REPO_URL + ")"
)

var BuildTime = "unknown"
var CommitHash = "unknown"
