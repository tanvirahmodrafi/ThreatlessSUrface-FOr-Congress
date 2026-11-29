// Package contract defines the extension-point interfaces for Tango's plugin system.
//
// All interfaces in this package are stable public API. Internal implementations
// live in internal/ and are wired through the plugin registry (pkg/plugin/).
//
// Contract packages have ZERO dependencies on internal packages  - they import
// only the Go standard library. This ensures that external plugin authors can
// depend on contract without pulling in the entire engine.
package contract
