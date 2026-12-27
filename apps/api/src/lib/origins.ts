export function parseAllowedOrigins(corsOrigin: string): string[] {
  return corsOrigin
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function isOriginAllowed(
  origin: string | undefined,
  allowedOrigins: string[],
): boolean {
  // Always allow non-browser clients that omit the Origin header (curl, automated tests)
  if (!origin) {
    return true;
  }

  if (allowedOrigins.includes('*')) {
    return true;
  }

  const normalized = origin.trim().replace(/\/+$/, '');
  return allowedOrigins.includes(normalized);
}

interface RequestHostHeaders {
  host?: string;
  'x-forwarded-host'?: string | string[];
}

export function getRequestHost(headers: RequestHostHeaders): string | undefined {
  const forwarded = headers['x-forwarded-host'];
  const rawForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const firstForwarded = rawForwarded?.split(',')[0]?.trim();
  return firstForwarded || headers.host || undefined;
}

// The API also serves the built SPA, so same-origin browser requests (including
// module scripts, which carry an Origin header) must pass CORS even when the
// public hostname was not listed in CORS_ORIGIN.
export function isSameOrigin(
  origin: string | undefined,
  requestHost: string | undefined,
): boolean {
  if (!origin || !requestHost) {
    return false;
  }
  try {
    return new URL(origin).host.toLowerCase() === requestHost.trim().toLowerCase();
  } catch {
    return false;
  }
}
