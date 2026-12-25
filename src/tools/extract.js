// Turns raw HTML into the small, readable slice of a page that an agent needs.
import { parseDocument } from 'htmlparser2';

const SKIP = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'canvas', 'button', 'form', 'select', 'option', 'picture', 'video', 'audio']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'li', 'ul', 'ol', 'table', 'tr', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dt', 'dd', 'dl', 'blockquote', 'pre', 'figure', 'figcaption', 'details', 'summary']);
const CHROME = new Set(['nav', 'footer', 'head']);

const decode = (s) => s.replace(/\u00a0/g, ' ');

function attr(el, name) {
  return el.attribs ? el.attribs[name] : undefined;
}

function textOf(node) {
  if (node.type === 'text') return node.data;
  if (!node.children) return '';
  return node.children.map(textOf).join('');
}

/**
 * @param {string} html
 * @param {string} baseUrl
 */
export function extractPage(html, baseUrl) {
  const doc = parseDocument(html, { decodeEntities: true });
  let title = '';
  let description = '';
  const links = [];
  const timeTags = [];
  const jsonLdDates = [];
  const parts = [];

  const visit = (node, inChrome) => {
    if (node.type === 'text') {
      if (inChrome) return;
      const t = decode(node.data).replace(/\s+/g, ' ');
      if (t.trim()) parts.push(t);
      return;
    }
    if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style' && node.type !== 'root') return;
    const name = (node.name || '').toLowerCase();

    if (name === 'title' && !title) title = textOf(node).trim();
    if (name === 'meta') {
      const key = (attr(node, 'name') || attr(node, 'property') || '').toLowerCase();
      if (!description && ['description', 'og:description'].includes(key)) description = (attr(node, 'content') || '').trim();
      if (!title && key === 'og:title') title = (attr(node, 'content') || '').trim();
    }
    if (name === 'script' && /ld\+json/i.test(attr(node, 'type') || '')) {
      try {
        const data = JSON.parse(textOf(node));
        const items = Array.isArray(data) ? data : data['@graph'] || [data];
        for (const it of items) {
          for (const k of ['startDate', 'endDate', 'validThrough']) if (it && typeof it[k] === 'string') jsonLdDates.push(`${k}: ${it[k]}`);
        }
      } catch {
        /* ignore broken JSON-LD */
      }
      return;
    }
    if (SKIP.has(name)) return;
    if (name === 'time') {
      const dt = attr(node, 'datetime');
      if (dt) timeTags.push(`${textOf(node).trim()} -> ${dt}`);
    }
    if (name === 'a') {
      const href = attr(node, 'href');
      const label = textOf(node).replace(/\s+/g, ' ').trim();
      if (href && !/^(#|javascript:|mailto:|tel:)/i.test(href)) {
        try {
          links.push({ text: label.slice(0, 80), href: new URL(href, baseUrl).toString() });
        } catch {
          /* ignore bad hrefs */
        }
      }
    }
    const idc = `${attr(node, 'id') || ''} ${attr(node, 'class') || ''}`;
    const chrome = inChrome || CHROME.has(name) || /cookie|consent|gdpr/i.test(idc);
    const isHeading = /^h[1-6]$/.test(name);
    if (BLOCK.has(name)) parts.push('\n');
    if (isHeading) parts.push('## ');
    if (name === 'li') parts.push('- ');
    if (name === 'td' || name === 'th') parts.push(' | ');
    for (const c of node.children || []) visit(c, chrome);
    if (BLOCK.has(name)) parts.push('\n');
  };
  visit(doc, false);

  const text = parts
    .join('')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l, i, arr) => l && !(l === '##' || l === '-') && !(i > 0 && l === arr[i - 1]))
    .join('\n');

  const seen = new Set();
  const uniqueLinks = links.filter((l) => {
    if (seen.has(l.href)) return false;
    seen.add(l.href);
    return true;
  });

  return { title, description, text, links: uniqueLinks, timeTags, jsonLdDates };
}

const KEYWORDS = [
  [/deadline|closes?|closing|due|ends?\b|submission|submit|cut-?off|last day|entries close/i, 5],
  [/eligib|eligible|open to|residents?|countr|age|18|years old|student|void where|prohibit|sanction/i, 5],
  [/prize|reward|winner|\$\s?\d|usd|cash|usdc|€|£/i, 3],
  [/judg|criteria|score|evaluat/i, 3],
  [/team|solo|individual|members?/i, 2],
  [/rule|terms|requirement|must include|template|tag|video|demo|repo|github/i, 2],
  [/in[- ]person|online|virtual|remote|hybrid|venue|location/i, 2],
  [/register|registration|sign up|apply/i, 2],
  [/\b(pst|pdt|pt|est|edt|et|cst|cet|utc|gmt|wat|ist|aoe|anywhere on earth|sgt|jst)\b|utc[+-]\d/i, 4],
  [/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\d{4}-\d{2}-\d{2}/i, 4],
];

const REPEAT_MIN_CHARS = 60;
// A section with one of these headings is what the reader came for.
const KEY_HEADING = /^## .*(eligib|who can|deadline|key dates|timeline|important dates)/i;

/**
 * Keep the parts of a page that answer "when, who, what to submit".
 * Headings and the opening are always kept; other chunks are ranked by
 * keyword score and returned in page order until the budget is spent.
 * `seen` holds the long lines the model already has: sites repeat their rules
 * inside a page and across pages, and repeats would push out the part it needs.
 */
export function focusText(text, maxChars = 9000, seen = new Set()) {
  if (text.length <= maxChars) return { text, truncated: false };
  const known = new Set(seen);
  const lines = text.split('\n').filter((line) => {
    if (line.length < REPEAT_MIN_CHARS) return true;
    if (known.has(line)) return false;
    known.add(line);
    return true;
  });
  const chunks = [];
  let current = [];
  for (const line of lines) {
    if (line.startsWith('## ') && current.length) {
      chunks.push(current.join('\n'));
      current = [];
    }
    current.push(line);
    if (current.join('\n').length > 700) {
      chunks.push(current.join('\n'));
      current = [];
    }
  }
  if (current.length) chunks.push(current.join('\n'));

  const scored = chunks.map((c, i) => {
    let score = 0;
    for (const [re, w] of KEYWORDS) if (re.test(c)) score += w;
    score /= Math.sqrt(Math.max(c.length, 80) / 80);
    if (KEY_HEADING.test(c) && c.includes('\n')) score += 10;
    if (i === 0) score += 100;
    return { i, c, score };
  });
  const picked = new Set();
  let used = 0;
  for (const s of [...scored].sort((a, b) => b.score - a.score)) {
    if (s.score <= 0) break;
    const add = s.c.length + 6;
    if (used + add > maxChars) continue;
    picked.add(s.i);
    used += add;
  }
  const out = [];
  let last = -1;
  for (const s of scored) {
    if (!picked.has(s.i)) continue;
    if (last !== -1 && s.i !== last + 1) out.push('[...]');
    out.push(s.c);
    last = s.i;
  }
  const focused = out.join('\n');
  for (const line of focused.split('\n')) if (line.length >= REPEAT_MIN_CHARS) seen.add(line);
  return { text: focused, truncated: true };
}

const RULE_LINK = /rule|terms|eligib|faq|official|guideline|details|resources|schedule|timeline|prize|judg/i;

export function rankLinks(links, pageUrl, limit = 12) {
  let host = '';
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./, '');
  } catch {
    /* ignore */
  }
  return links
    .map((l) => {
      let score = 0;
      if (RULE_LINK.test(l.text) || RULE_LINK.test(l.href)) score += 5;
      try {
        const h = new URL(l.href).hostname.replace(/^www\./, '');
        if (h === host || h.endsWith(`.${host}`)) score += 2;
      } catch {
        score -= 5;
      }
      if (/login|signin|sign_in|signup|register|share|twitter|x\.com|facebook|linkedin|instagram|youtube|discord|privacy|cookie/i.test(l.href)) score -= 4;
      return { ...l, score };
    })
    .filter((l) => l.score >= 4)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ text, href }) => ({ text, href }));
}

export const estimateTokens = (s) => Math.ceil(String(s || '').length / 4);
