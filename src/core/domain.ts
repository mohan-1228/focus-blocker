/**
 * Normalizes a typed domain, or returns null if it isn't a valid domain.
 *
 * Placeholder for the walking skeleton (issue #7): trims, lowercases and checks a `name.tld` shape.
 * The full rules from architecture §5 (URL parsing, punycode, `www.` stripping, rejecting IPs and
 * `localhost`) replace this in issue #8.
 */
export function normalizeDomain(input: string): string | null {
  const domain = input.trim().toLowerCase();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) ? domain : null;
}
