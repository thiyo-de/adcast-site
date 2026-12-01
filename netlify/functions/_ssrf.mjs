import dns from 'node:dns/promises';

const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_MAX_REDIRECTS = 3;

/**
 * Strip surrounding IPv6 brackets and zone suffixes before classification.
 */
function normalizeIpHost(ip) {
  return String(ip || '').trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
}

/**
 * Return true if an IPv4 or IPv6 literal falls inside a private, loopback,
 * link-local, metadata, multicast, or unspecified range.
 */
export function isPrivateIp(rawIp) {
  const ip = normalizeIpHost(rawIp);
  if (!ip) return true;

  if (ip.includes('.') && !ip.includes(':')) {
    const parts = ip.split('.').map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some(isNaN)) return true;
    if (parts[0] === 127) return true; // Loopback 127.0.0.0/8
    if (parts[0] === 10) return true;  // RFC1918 10.0.0.0/8
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // RFC1918 172.16.0.0/12
    if (parts[0] === 192 && parts[1] === 168) return true; // RFC1918 192.168.0.0/16
    if (parts[0] === 169 && parts[1] === 254) return true; // Link-local / Cloud Metadata 169.254.0.0/16
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT 100.64.0.0/10
    if (parts[0] === 0 || parts[0] >= 224) return true; // Unspecified / Multicast / Reserved
    return false;
  }

  if (ip.includes(':')) {
    if (ip === '::1' || ip === '::') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // Link-local fe80::/10
    if (ip.includes(':ffff:')) {
      const v4 = ip.split(':ffff:').pop();
      if (v4 && v4.includes('.') && isPrivateIp(v4)) return true;
    }
    return false;
  }

  return true;
}

/**
 * Check whether a hostname matches one of the allowed base domains (exact or subdomain).
 */
export function isAllowedHost(hostname, allowedHosts = []) {
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) return true;
  const host = String(hostname || '').toLowerCase();
  return allowedHosts.some((base) => {
    const clean = String(base || '').toLowerCase().trim();
    return clean && (host === clean || host.endsWith(`.${clean}`));
  });
}

/**
 * Validate URL scheme, hostname, optional allowlist, and DNS records against SSRF.
 */
export async function validateUrlDns(rawUrl, options = {}) {
  const {
    allowHttp = true,
    allowedHosts = null,
    dnsLookup = dns.lookup
  } = options;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Malformed URL provided.');
  }

  const permittedProtocols = allowHttp ? ['http:', 'https:'] : ['https:'];
  if (!permittedProtocols.includes(parsed.protocol)) {
    throw new Error(`Invalid protocol: ${parsed.protocol}. Permitted: ${permittedProtocols.join(', ')}`);
  }

  const host = normalizeIpHost(parsed.hostname);
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Destination blocked by SSRF defense.');
  }

  if (allowedHosts && !isAllowedHost(host, allowedHosts)) {
    throw new Error(`Host "${host}" is not in the permitted resolver allowlist.`);
  }

  // Literal IPv4 or IPv6 check prior to DNS lookup
  const isIpLiteral = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':');
  if (isIpLiteral) {
    if (isPrivateIp(host)) {
      throw new Error(`SSRF Blocked: ${host} is an internal or private IP address.`);
    }
    return { parsed, host, ip: host };
  }

  const addresses = await dnsLookup(host, { all: true });
  if (!addresses || addresses.length === 0) {
    throw new Error(`DNS resolution failed for host: ${host}`);
  }

  for (const record of addresses) {
    if (isPrivateIp(record.address)) {
      throw new Error(`SSRF Blocked: ${host} resolved to internal/private IP ${record.address}`);
    }
  }

  return { parsed, host, ip: addresses[0].address };
}

/**
 * Fetch an external URL with timeout control and per-hop SSRF validation across redirects.
 */
export async function ssrfSafeFetch(rawUrl, fetchInit = {}, guardOptions = {}) {
  const {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    allowHttp = true,
    allowedHosts = null,
    allowedRedirectHosts = null,
    dnsLookup = dns.lookup
  } = guardOptions;

  let currentUrl = rawUrl;
  let hops = 0;

  while (true) {
    await validateUrlDns(currentUrl, {
      allowHttp,
      allowedHosts: hops === 0 ? allowedHosts : allowedRedirectHosts,
      dnsLookup
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(currentUrl, {
        ...fetchInit,
        redirect: 'manual',
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.('location');
      if (!location || hops >= maxRedirects) {
        return { response: res, finalUrl: currentUrl };
      }
      const nextUrl = new URL(location, currentUrl).href;
      currentUrl = nextUrl;
      hops += 1;
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }
}
