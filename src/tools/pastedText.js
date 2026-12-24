// Page text a user pasted because the site would not let Cutoff read it.
export const MAX_PASTED_CHARS = 100000;
export const MIN_PASTED_CHARS = 40;

/** Clean the text and split very long lines, so the page trimmer can choose between parts of it. */
export function cleanPastedText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .slice(0, MAX_PASTED_CHARS)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .flatMap((line) => (line.length > 600 ? line.match(/.{1,600}(?:\s|$)|.{1,600}/g).map((part) => part.trim()) : [line]))
    .join('\n');
}

export const linksInText = (text) => text.match(/https?:\/\/[^\s<>"')\]]+/g)?.map((link) => link.replace(/[.,;:!?]+$/, '')) || [];
