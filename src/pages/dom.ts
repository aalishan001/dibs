// Builds the page from plain text only. Nothing here can turn text into HTML.
type Props = Record<string, string | boolean | ((e: Event) => void) | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === "function") e.addEventListener(k, v);
    else if (v === true) e.setAttribute(k, "");
    else if (typeof v === "string") e.setAttribute(k, v);
  }
  e.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return e;
}

// Only ordinary web links, whatever a backup file or an API says.
export const link = (url: string | undefined, text: string) => (url?.startsWith("https://") ? h("a", { href: url, target: "_blank", rel: "noreferrer" }, text) : null);
export const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const ask = <T = { text: string; tone?: string; act?: string }>(message: object): Promise<T> => chrome.runtime.sendMessage(message);

export function saveFile(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
