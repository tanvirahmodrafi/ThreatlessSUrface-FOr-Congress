"""Product names to NVD vendor/product pairs: CPE parsing and the alias table.

Scanners name products their own way (httpx: "Apache HTTP Server", Nmap:
"Apache httpd"); NVD wants ``apache:http_server``. Every alias below was
checked to exist in NVD's CPE dictionary. A name with no alias falls back to
``name:name`` (NVD's spelling for many products, e.g. ``grafana:grafana``).
Library entries also carry a package ecosystem so OSV/GitHub ranges match.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from urllib.parse import unquote

from surveillance_mcp.sources.records import norm_name


@dataclass(frozen=True)
class Candidate:
    vendor: str  # '' for a package (ecosystem) candidate
    product: str
    ecosystem: str | None = None
    via: str = "alias"  # cpe | alias | name


def _c(vendor: str, product: str) -> Candidate:
    return Candidate(vendor, product)


def _pkg(ecosystem: str, name: str) -> Candidate:
    return Candidate("", name, ecosystem)


ALIASES: dict[str, list[Candidate]] = {
    "php": [_c("php", "php")],
    "wordpress": [_c("wordpress", "wordpress")],
    "nginx": [_c("f5", "nginx"), _c("nginx", "nginx")],
    "apache http server": [_c("apache", "http_server")],
    "apache httpd": [_c("apache", "http_server")],
    "openssh": [_c("openbsd", "openssh")],
    "microsoft iis": [_c("microsoft", "internet_information_services")],
    "microsoft-iis": [_c("microsoft", "internet_information_services")],
    "microsoft iis httpd": [_c("microsoft", "internet_information_services")],
    "iis": [_c("microsoft", "internet_information_services")],
    "mysql": [_c("oracle", "mysql"), _c("mysql", "mysql")],
    "mariadb": [_c("mariadb", "mariadb")],
    "cpanel": [_c("cpanel", "cpanel")],
    "openssl": [_c("openssl", "openssl")],
    "apache tomcat": [_c("apache", "tomcat")],
    "tomcat": [_c("apache", "tomcat")],
    "litespeed": [_c("litespeedtech", "litespeed_web_server")],
    "exim": [_c("exim", "exim")],
    "exim smtpd": [_c("exim", "exim")],
    "postfix": [_c("postfix", "postfix")],
    "postfix smtpd": [_c("postfix", "postfix")],
    "dovecot": [_c("dovecot", "dovecot")],
    "dovecot imapd": [_c("dovecot", "dovecot")],
    "dovecot pop3d": [_c("dovecot", "dovecot")],
    "proftpd": [_c("proftpd", "proftpd")],
    "drupal": [_c("drupal", "drupal")],
    "joomla": [_c("joomla", "joomla\\!")],
    "elementor": [_c("elementor", "elementor"), _c("elementor", "website_builder")],
    "site kit": [_c("google", "site_kit")],
    "postgresql": [_c("postgresql", "postgresql")],
    "redis": [_c("redis", "redis")],
    "isc bind": [_c("isc", "bind")],
    "openresty": [_c("openresty", "openresty")],
    "haproxy": [_c("haproxy", "haproxy")],
    "node.js": [_c("nodejs", "node.js")],
    "phpmyadmin": [_c("phpmyadmin", "phpmyadmin")],
    "roundcube": [_c("roundcube", "webmail")],
    "grafana": [_c("grafana", "grafana")],
    "jenkins": [_c("jenkins", "jenkins")],
    "elasticsearch": [_c("elastic", "elasticsearch")],
    "squid": [_c("squid-cache", "squid")],
    "squid http proxy": [_c("squid-cache", "squid")],
    "lighttpd": [_c("lighttpd", "lighttpd")],
    "caddy": [_c("caddyserver", "caddy")],
    "varnish": [_c("varnish-cache", "varnish"), _c("varnish_cache_project", "varnish_cache")],
    "samba": [_c("samba", "samba")],
    "samba smbd": [_c("samba", "samba")],
    "woocommerce": [_c("woocommerce", "woocommerce")],
    "yoast seo": [_c("yoast", "yoast_seo")],
    "contact form 7": [_c("rocklobster", "contact_form_7")],
    "next.js": [_c("vercel", "next.js"), _c("zeit", "next.js"), _pkg("npm", "next")],
    "webpack": [_c("webpack.js", "webpack"), _pkg("npm", "webpack")],
    "jquery ui": [_c("jqueryui", "jquery_ui"), _c("jquery", "jquery_ui"), _pkg("npm", "jquery-ui")],
    "swagger ui": [_c("smartbear", "swagger-ui"), _pkg("npm", "swagger-ui-dist")],
    "litespeed cache": [_c("litespeedtech", "litespeed_cache")],
    "metaslider": [_c("metaslider", "slider\\,_gallery\\,_and_carousel")],
    # Front-end libraries: NVD CPE plus the npm package.
    "jquery": [_c("jquery", "jquery"), _pkg("npm", "jquery")],
    "bootstrap": [_c("getbootstrap", "bootstrap"), _pkg("npm", "bootstrap")],
    "lodash": [_c("lodash", "lodash"), _pkg("npm", "lodash")],
    "react": [_c("facebook", "react"), _pkg("npm", "react")],
    "angularjs": [_c("angularjs", "angular.js"), _pkg("npm", "angular")],
    "moment.js": [_c("momentjs", "moment"), _pkg("npm", "moment")],
    "express": [_c("expressjs", "express"), _pkg("npm", "express")],
    "laravel": [_c("laravel", "laravel"), _pkg("packagist", "laravel/framework")],
}
for _alias in ("nodejs", "node"):
    ALIASES[_alias] = ALIASES["node.js"]

# Names that are too generic to fall back to name:name ("Apache" is a
# foundation with hundreds of products; "Cloudflare" is a CDN, not software).
NO_FALLBACK = {
    "apache",
    "java",
    # Hosting, CDN, analytics and protocol tags httpx reports: not software
    # the customer runs, so never matched by name.
    "cloudflare",
    "cloudflare browser insights",
    "fastly",
    "vercel",
    "amazon web services",
    "github pages",
    "hostinger",
    "jsdelivr",
    "google analytics",
    "microsoft power bi",
    "http/2",
    "http/3",
    "hsts",
}


def parse_cpe(cpe: str) -> tuple[str, str, str, str | None] | None:
    """CPE 2.2 URI or 2.3 string -> (part, vendor, product, version or None)."""
    cpe = (cpe or "").strip()
    if cpe.startswith("cpe:2.3:"):
        parts = cpe.split(":")
        if len(parts) < 6:
            return None
        part, vendor, product, version = parts[2], parts[3], parts[4], parts[5]
    elif cpe.startswith("cpe:/"):
        parts = [unquote(p) for p in cpe[5:].split(":")]
        if len(parts) < 3:
            return None
        part, vendor, product = parts[0], parts[1], parts[2]
        version = parts[3] if len(parts) > 3 else None
    else:
        return None
    version = None if version in (None, "", "*", "-") else version
    return part, vendor.lower(), product.lower(), version


def to_cpe23(cpe22: str) -> str:
    """``cpe:/a:php:php:8.1.2`` -> ``cpe:2.3:a:php:php:8.1.2:*:*:*:*:*:*:*``."""
    parsed = parse_cpe(cpe22)
    if parsed is None:
        raise ValueError(f"not a CPE: {cpe22}")
    part, vendor, product, version = parsed
    fields = [part, vendor, product, version or "*"] + ["*"] * 7
    return "cpe:2.3:" + ":".join(fields)


_PAREN = re.compile(r"\s*\(.*?\)\s*")


def _key(name: str) -> str:
    return " ".join(_PAREN.sub(" ", name or "").lower().split())


def resolve(
    product: str | None, vendor: str | None = None, cpe: str | None = None
) -> list[Candidate]:
    """Every NVD (or package) identity this service could be; [] if unknown."""
    if cpe and (parsed := parse_cpe(cpe)):
        return [Candidate(parsed[1], parsed[2], via="cpe")]
    key = _key(product or "")
    if not key:
        return []
    if key in ALIASES:
        return ALIASES[key]
    if vendor:
        return [Candidate(norm_name(vendor), norm_name(key), via="name")]
    if key in NO_FALLBACK:
        return []
    name = norm_name(key)
    return [Candidate(name, name, via="name")]
