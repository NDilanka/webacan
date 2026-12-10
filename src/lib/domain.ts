// Client-safe domain checks. Server code re-runs these before any network call.
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^[a-z]{2,63}$/;
const IPV4_LITERAL = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const BLOCKED_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.lan',
  '.home.arpa',
  '.corp',
  '.test',
  '.example',
  '.invalid',
  '.onion',
];

export function normalizeDomain(raw: string): string {
  let value = raw.trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  value = value.split(/[/?#]/)[0] ?? '';
  return value.replace(/\.$/, '');
}

/** Returns a user-facing problem, or null when the domain is a plausible public name. */
export function validatePublicDomain(domain: string): string | null {
  if (!domain) return 'Enter a public domain such as stripe.com.';
  if (domain.length > 253) return 'That domain is too long.';
  if (domain.includes(':')) return 'Enter a domain without a port or credentials.';
  if (IPV4_LITERAL.test(domain)) return 'Enter a domain name, not an IP address.';
  const labels = domain.split('.');
  if (labels.length < 2) return 'Enter a full domain such as stripe.com.';
  if (!labels.every((label) => LABEL.test(label))) {
    return 'That domain has characters a public website name cannot have.';
  }
  if (!TLD.test(labels[labels.length - 1] ?? '')) {
    return 'Enter a domain with a valid top-level domain such as .com.';
  }
  if (domain === 'localhost' || BLOCKED_SUFFIXES.some((suffix) => domain.endsWith(suffix))) {
    return 'Local and internal names are not allowed.';
  }
  return null;
}
