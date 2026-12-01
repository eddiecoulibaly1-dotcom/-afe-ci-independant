import type { IncomingMessage } from "node:http";

export interface AuthUser {
  id: string;
  email?: string;
  role?: string;
}

function config() {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!rawUrl || !publishableKey) return null;

  // SUPABASE_URL must be the project base URL, not an Auth/REST endpoint.
  // Normalize accidental suffixes such as /auth/v1 or /rest/v1 so callers
  // can safely append /auth/v1/... without producing an invalid request path.
  let url: string;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    url = parsed.origin;
  } catch {
    return null;
  }

  return { url, publishableKey };
}

export function publicAuthConfig() {
  const cfg = config();
  if (!cfg) return null;
  return { supabaseUrl: cfg.url, url: cfg.url, publishableKey: cfg.publishableKey };
}

export async function authenticateRequest(req: IncomingMessage): Promise<AuthUser | null> {
  const cfg = config();
  const header = req.headers.authorization;
  if (!cfg || typeof header !== "string") return null;

  // RFC 9110 treats the authentication scheme case-insensitively. Keep the
  // credential itself opaque, but reject whitespace/control separators so a
  // malformed header cannot trigger a network request.
  const bearer = /^Bearer[ \t]+([^\s]+)$/i.exec(header);
  if (!bearer) return null;
  const accessToken = bearer[1];
  if (!accessToken || accessToken.length > 8192) return null;

  try {
    const response = await fetch(`${cfg.url}/auth/v1/user`, {
      method: "GET",
      redirect: "error",
      headers: {
        apikey: cfg.publishableKey,
        Authorization: `Bearer ${accessToken}`
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return null;
    const user = await response.json() as { id?: unknown; email?: unknown; role?: unknown };
    if (typeof user.id !== "string" || !user.id.trim()) return null;
    const authenticated: AuthUser = { id: user.id.trim() };
    if (typeof user.email === "string" && user.email.trim()) authenticated.email = user.email.trim();
    if (typeof user.role === "string" && user.role.trim()) authenticated.role = user.role.trim();
    return authenticated;
  } catch {
    return null;
  }
}
