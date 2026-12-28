// A same-origin path from untrusted input (a `from` query param or deep link),
// or "/" for anything else. Parsed rather than prefix-checked: browsers read a
// backslash as a slash, so "/\evil.com" starts with a single "/" and still
// leaves the site.
const BASE = "https://kcals.invalid";

export function safePath(path: string | null | undefined): string {
  if (!path || !path.startsWith("/")) return "/";
  try {
    const url = new URL(path, BASE);
    if (url.origin !== BASE) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
