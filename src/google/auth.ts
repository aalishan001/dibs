// Google sign-in, token flow. Nothing long-lived is stored: the one-hour token
// sits in storage.session, which is memory only.
import { Plain } from "../core/plain.ts";

export const SCOPE = "https://www.googleapis.com/auth/calendar.app.created";

export type Token = { value: string; expiresAt: number };

export class AuthError extends Error {
  code: string;
  constructor(code: string) {
    super(`Google sign-in: ${code}`);
    this.code = code;
  }
}

export function authUrl(o: { clientId: string; redirect: string; state: string; silent: boolean; hint?: string; scope?: string }): string {
  const q = new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirect,
    response_type: "token",
    scope: o.scope ?? SCOPE,
    state: o.state,
  });
  if (o.silent) q.set("prompt", "none");
  if (o.hint) q.set("login_hint", o.hint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export function readRedirect(url: string, state: string, now: number, scope = SCOPE): Token {
  const u = new URL(url);
  const q = new URLSearchParams(u.hash.slice(1) || u.search.slice(1));
  if (q.get("state") !== state) throw new AuthError("the answer doesn't belong to this request");
  const error = q.get("error");
  if (error) throw new AuthError(error.slice(0, 80));
  const value = q.get("access_token");
  const seconds = Number(q.get("expires_in"));
  if (!value || !(seconds > 0)) throw new AuthError("no token in the answer");
  if (!(q.get("scope") ?? "").split(" ").includes(scope)) throw new AuthError("the calendar permission was not granted");
  return { value, expiresAt: now + seconds * 1000 };
}

// A token for any wider permission is handed back and never stored.
export async function getToken(o: { clientId: string; silent: boolean; patient?: boolean; hint?: string; scope?: string }): Promise<Token> {
  const state = crypto.randomUUID();
  const url = authUrl({ ...o, redirect: chrome.identity.getRedirectURL(), state });
  const answer = await chrome.identity.launchWebAuthFlow(
    o.silent
      ? { url, interactive: false, abortOnLoadForNonInteractive: !o.patient, timeoutMsForNonInteractive: 10_000 }
      : { url, interactive: true },
  );
  if (!answer) throw new AuthError("the sign-in window closed without an answer");
  const token = readRedirect(answer, state, Date.now(), o.scope);
  if (!o.scope) await chrome.storage.session.set({ token });
  return token;
}

export async function savedToken(): Promise<Token | undefined> {
  return (await chrome.storage.session.get("token")).token as Token | undefined;
}

// A token that works now: the saved one, or a new one fetched without any window.
let renewing: Promise<string> | undefined;
export async function freshToken(o: { clientId?: string; hint?: string }): Promise<string> {
  const saved = await savedToken();
  if (saved && saved.expiresAt - Date.now() > 60_000) return saved.value;
  if (!o.clientId) throw new Plain("Connect Google Calendar in Settings first.", "settings");
  const clientId = o.clientId;
  const hint = o.hint ? { hint: o.hint } : {};
  renewing ??= getToken({ clientId, silent: true, ...hint })
    .catch(() => getToken({ clientId, silent: true, patient: true, ...hint }))
    .then((t) => t.value)
    .catch(() => {
      throw navigator.onLine ? new Plain("Google sign-in expired. Click to reconnect.", "connect") : new Plain("You're offline.");
    })
    .finally(() => { renewing = undefined; });
  return renewing;
}
export const forgetToken = () => chrome.storage.session.remove("token");

// Takes back every permission at Google's end too. That needs a token that still works, so an
// expired one is renewed first. False means Google still remembers the yes.
export async function revoke(o: { clientId?: string; hint?: string }): Promise<boolean> {
  const token = await freshToken(o).catch(() => undefined);
  await forgetToken();
  if (!token) return false;
  return fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token }) }).then((r) => r.ok, () => false);
}
