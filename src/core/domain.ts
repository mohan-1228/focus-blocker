// Domain rules (architecture §5): normalizeDomain is the single validator of typed domains.

/** Longest valid domain name and label (RFC 1035). */
const MAX_LENGTH = 253;
const MAX_LABEL = 63;
/** Letters, digits and inner hyphens: the label form Chrome's blocking rule accepts. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;
const IPV4 = /^\d+(\.\d+){3}$/;
/** Characters the URL parser would silently decode or rewrite, changing which site is blocked. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const REWRITTEN = /[\\%\u0000-\u001f\u007f]/;

/**
 * Normalizes what the user typed into a bare domain (e.g. " https://WWW.Instagram.com/ " →
 * "instagram.com"), or returns null if it can't be blocked as a domain.
 *
 * Strips the scheme, port, path, a trailing dot and only a leading "www."; other subdomains are
 * kept. Rejects IPs, localhost, single-label names, credentials and non-http(s) schemes.
 */
export function normalizeDomain(input: string): string | null {
  const text = input.trim().toLowerCase();
  if (text === "" || /\s/.test(text) || REWRITTEN.test(text)) return null;

  let url: URL;
  try {
    // The URL parser also converts non-ASCII names to punycode ("bücher.de" → "xn--bcher-kva.de").
    url = new URL(HAS_SCHEME.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;

  let host = url.hostname;
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.startsWith("www.")) host = host.slice("www.".length);

  // The parser canonicalizes IPv4 forms like "1.2.3" to "1.2.0.3"; IPv6 hosts start with "[".
  if (host === "localhost" || host.startsWith("[") || IPV4.test(host))
    return null;
  if (host.length > MAX_LENGTH) return null;
  const labels = host.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((label) => label.length <= MAX_LABEL && LABEL.test(label)))
    return null;
  return host;
}

/**
 * True if `url` is an http(s) page whose host is a listed domain or one of its subdomains, the
 * same match the blocking rule's `requestDomains` makes (architecture §5). Used to find open tabs
 * to reload at session start. Never throws: non-web pages, malformed and missing URLs are false.
 */
export function urlMatchesList(
  url: string | undefined,
  list: readonly string[],
): boolean {
  if (url === undefined || !URL.canParse(url)) return false;
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  let host = parsed.hostname; // already lowercase, without the port
  if (host.endsWith(".")) host = host.slice(0, -1);
  return list.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
