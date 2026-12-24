// Which pages the agent may open: the link the user gave, and links found on
// pages it has already read. Without this, a model that is refused by a site can
// pick any address on the web, such as a public proxy that fetches the page for it.

const keyOf = (raw, base) => {
  try {
    const u = new URL(String(raw).trim(), base);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return null;
  }
};

export function allowedPages(startUrl) {
  const start = keyOf(startUrl);
  const allowed = new Set([start]);
  return {
    add(links) {
      for (const link of links) {
        const key = keyOf(link);
        if (key) allowed.add(key);
      }
    },
    has: (url) => allowed.has(keyOf(url)),
    isStart: (url) => keyOf(url) === start,
  };
}

export const NOT_LINKED = "You may only open the user's link and links found on pages you have read. Do not use other sites or proxies to reach a page.";
