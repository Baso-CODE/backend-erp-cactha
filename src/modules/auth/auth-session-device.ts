// Advisory display labels only. Never persist a raw User-Agent or IP address.
export function deviceLabel(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ua = value.slice(0, 1024);
  const os = /iPhone|iPad|iPod/i.test(ua) ? "iOS / iPadOS" : /Android/i.test(ua) ? "Android" : /Windows/i.test(ua) ? "Windows" : /Macintosh|Mac OS X/i.test(ua) ? "macOS" : /CrOS/i.test(ua) ? "ChromeOS" : /Linux/i.test(ua) ? "Linux" : "Unknown OS";
  const browser = /Edg(?:e|A|iOS)?\//i.test(ua) ? "Edge" : /OPR\/|Opera/i.test(ua) ? "Opera" : /Firefox\/|FxiOS\//i.test(ua) ? "Firefox" : /Chrome\/|CriOS\//i.test(ua) ? "Chrome" : /Safari\//i.test(ua) ? "Safari" : "Unknown browser";
  return `${browser} — ${os}`;
}
