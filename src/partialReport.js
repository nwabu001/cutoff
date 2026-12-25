// What Cutoff hands back when a run ends without a finished report. It only
// keeps what the run already found, checks it against the pages that were read,
// and lists every fact that is missing. It never fills a gap.

const flat = (s) => String(s ?? '').normalize('NFKC').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Facts the rules actually state. "unknown", empty lists and nulls say nothing. */
const statesSomething = (facts) =>
  isObject(facts) && Object.entries(facts).some(([k, v]) => k !== 'unclear_points' && v != null && v !== '' && v !== 'unknown' && !(Array.isArray(v) && !v.length));

const WHY = {
  max_steps: 'Cutoff ran out of steps before it finished this report.',
  rejected_tool_calls: 'The model kept sending broken tool calls, so Cutoff stopped before it finished this report.',
  no_report: 'The model did not hand in a finished report.',
};

/**
 * @param {{ reason: string, draft?: object|null, facts?: object|null, deadlineText?: string, timezoneHint?: string, pages: { url: string, title?: string, text?: string }[] }} run
 *   draft: the last report that failed validation; facts: what check_eligibility was given;
 *   deadlineText and timezoneHint: what resolve_deadline last turned into a date.
 */
export function buildPartialReport({ reason, draft, facts, deadlineText, timezoneHint, pages }) {
  const d = isObject(draft) ? draft : {};
  const read = pages.map((p) => ({ url: p.url, text: flat(p.text) }));
  const pageWith = (quote) => (flat(quote) ? read.find((p) => p.text.includes(flat(quote))) : undefined);

  const onPage = (v) => (pageWith(text(v)) ? text(v) : '');
  // A prize line is often reworded, so its numbers are what must be on the page.
  const numbers = text(d.prize_summary).match(/\d[\d,.]*\d|\d/g) || [];
  const prizes = numbers.some((n) => n.length > 1) && numbers.filter((n) => n.length > 1).every((n) => pageWith(n)) ? text(d.prize_summary) : '';

  // A deadline or a quote that is not on a page we read is dropped, whoever wrote it.
  const deadline = [text(d.deadline_text), text(deadlineText)].find(pageWith) || '';
  const sources = (Array.isArray(d.sources) ? d.sources : []).filter((s) => isObject(s) && text(s.quote) && pageWith(s.quote)).map((s) => ({ ...s, claim: text(s.claim) || 'From the page' }));
  if (deadline && !sources.some((s) => flat(s.quote).includes(flat(deadline)))) sources.unshift({ claim: 'Deadline', quote: deadline, url: pageWith(deadline).url });
  const known = [d.eligibility_facts, facts].find(statesSomething);

  const report = {
    name: onPage(d.name) || text(pages[0]?.title) || new URL(pages[0].url).host,
    organizer: onPage(d.organizer),
    prize_summary: prizes,
    deadline_text: deadline,
    deadline_timezone_hint: onPage(d.deadline_timezone_hint) || onPage(timezoneHint),
    eligibility_facts: known || {},
    submission_checklist: list(d.submission_checklist),
    judging_criteria: list(d.judging_criteria),
    sources,
    confidence: 'low',
    partial: true,
  };
  report.missing = [
    !deadline && 'the deadline',
    !known && 'who can enter',
    !report.prize_summary && 'the prizes',
    !report.submission_checklist.length && 'what to submit',
    !report.judging_criteria.length && 'how it is judged',
  ].filter(Boolean);
  report.warnings = [
    `${WHY[reason] || WHY.no_report}${report.missing.length ? ` Not found: ${report.missing.join(', ')}.` : ''} Check the official page before you rely on it.`,
    ...(deadline ? ['Check that the date shown is the submission deadline.'] : []),
    ...list(d.warnings),
  ];
  return report;
}
