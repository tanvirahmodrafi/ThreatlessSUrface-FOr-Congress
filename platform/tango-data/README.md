# tango-data

Data files for Tango: wordlists, DNS resolvers, and OSINT dork patterns.

Kept separate from the engine binary so updates to data files don't require rebuilding Tango.

## Install

```bash
tango install data --preset
```

Or clone manually:

```bash
git clone https://github.com/ThreatlessHQ/tango-data.git ~/tango-core/data
```

## Structure

```
wordlists/
  dns/          DNS subdomain wordlists (small.txt, altdns.txt, srv-names.txt)
  content/      Directory and file brute-force lists (small, short, long variants)
  osint/        GitHub dork patterns
mics/
  resolvers.txt           Seed DNS resolvers (auto-refreshed from TrueResolvers)
  trusted-resolvers.txt   Trusted upstream resolvers
```

## Sources

- DNS and content wordlists: [SecLists](https://github.com/danielmiessler/SecLists)
- GitHub dorks: [techgaun/github-dorks](https://github.com/techgaun/github-dorks)
- DNS resolvers: [TrueResolvers](https://github.com/0xAb1d/TrueResolvers)
