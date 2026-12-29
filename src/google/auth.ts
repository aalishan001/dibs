// Google sign-in, token flow. Nothing long-lived is stored: the one-hour token
// sits in storage.session, which is memory only.
export const SCOPE = "https://www.googleapis.com/auth/calendar.app.created";

export type Token = { value: string; expiresAt: number };

export class AuthError extends Error {
  code: string;
  constructor(code: string) {
    super(`Google sign-in: ${code}`);
    this.code = code;
  }
}

export function authUrl(o: { clientId: string; redirect: string; state: string; silent: boolean; hint?: string }): string {
  const q = new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirect,
    response_type: "token",
    scope: SCOPE,
    state: o.state,
  });
  if (o.silent) q.set("prompt", "none");
  if (o.hint) q.set("login_hint", o.hint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export function readRedirect(url: string, state: string, now: number): Token {
  const u = new URL(url);
  const q = new URLSearchParams(u.hash.slice(1) || u.search.slice(1));
  if (q.get("state") !== state) throw new AuthError("the answer doesn't belong to this request");
  const error = q.get("error");
  if (error) throw new AuthError(error.slice(0, 80));
  const value = q.get("access_token");
  const seconds = Number(q.get("expires_in"));
  if (!value || !(seconds > 0)) throw new AuthError("no token in the answer");
  if (!(q.get("scope") ?? "").split(" ").includes(SCOPE)) throw new AuthError("the calendar permission was not granted");
  return { value, expiresAt: now + seconds * 1000 };
}

export async function getToken(o: { clientId: string; silent: boolean; patient?: boolean; hint?: string }): Promise<Token> {
  const state = crypto.randomUUID();
  const url = authUrl({ ...o, redirect: chrome.identity.getRedirectURL(), state });
  const answer = await chrome.identity.launchWebAuthFlow(
    o.silent
      ? { url, interactive: false, abortOnLoadForNonInteractive: !o.patient, timeoutMsForNonInteractive: 10_000 }
      : { url, interactive: true },
  );
  if (!answer) throw new AuthError("the sign-in window closed without an answer");
  const token = readRedirect(answer, state, Date.now());
  await chrome.storage.session.set({ token });
  return token;
}

export async function savedToken(): Promise<Token | undefined> {
  return (await chrome.storage.session.get("token")).token as Token | undefined;
}
