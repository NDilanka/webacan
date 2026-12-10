import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export class HostError extends Error {}

function isPrivateV4(address: string): boolean {
  const [a = -1, b = -1] = address.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 0 || b === 168)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

function isPrivateV6(address: string): boolean {
  const lower = address.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice(7);
    return isIP(tail) === 4 ? isPrivateV4(tail) : true;
  }
  if (lower.startsWith('::')) return true;
  const head = parseInt(lower.split(':')[0] ?? '0', 16);
  if ((head & 0xfe00) === 0xfc00) return true;
  if ((head & 0xffc0) === 0xfe80) return true;
  if ((head & 0xff00) === 0xff00) return true;
  if (lower.startsWith('2001:db8')) return true;
  return false;
}

export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return isPrivateV4(address);
  if (version === 6) return isPrivateV6(address);
  return true;
}

export type LookupFn = (host: string) => Promise<Array<{ address: string }>>;

const systemLookup: LookupFn = (host) => lookup(host, { all: true, verbatim: true });

/**
 * Resolves the domain and refuses it if any address is private, loopback, link-local or reserved.
 * The lookup is injectable so tests can run without DNS.
 */
export async function resolvePublicHost(domain: string, lookupFn: LookupFn = systemLookup): Promise<string[]> {
  let records: Array<{ address: string }>;
  try {
    records = await lookupFn(domain);
  } catch {
    throw new HostError(`${domain} does not resolve in public DNS.`);
  }
  if (records.length === 0) throw new HostError(`${domain} does not resolve in public DNS.`);
  const addresses = records.map((record) => record.address);
  if (addresses.some(isPrivateAddress)) {
    throw new HostError(`${domain} points at a private or reserved address, so WebAcan will not build it.`);
  }
  return addresses;
}
