// The report the agent must hand back, as a tool schema plus a validator.

const str = (description) => ({ type: 'string', description });
const strArr = (description) => ({ type: 'array', items: { type: 'string' }, description });

export const eligibilityFactsSchema = {
  type: 'object',
  description: 'What the rules say about who can enter. Use null when the page does not say.',
  properties: {
    min_age: { type: ['integer', 'null'] },
    max_age: { type: ['integer', 'null'] },
    students_only: { type: ['boolean', 'null'] },
    allowed_countries: { type: 'array', items: { type: 'string' }, description: 'Only if the rules list who may enter. Use ["worldwide"] if open globally.' },
    excluded_countries: { type: 'array', items: { type: 'string' } },
    prize_excluded_countries: { type: 'array', items: { type: 'string' }, description: 'Countries that can take part but cannot win.' },
    prize_allowed_countries: { type: 'array', items: { type: 'string' }, description: 'Only if prizes are limited to citizens or residents of certain countries, e.g. ["United States"], even when anyone may take part.' },
    format: { type: 'string', enum: ['online', 'in_person', 'hybrid', 'unknown'] },
    location: { type: ['string', 'null'] },
    solo_allowed: { type: ['boolean', 'null'] },
    max_team_size: { type: ['integer', 'null'] },
    paid_entry: { type: ['boolean', 'null'] },
    unclear_points: strArr('Rules that are missing or contradict each other.'),
  },
  required: ['format'],
};

export const reportProperties = {
  name: str('Name of the hackathon or challenge.'),
  organizer: str('Who runs it.'),
  prize_summary: str('Total prizes in one short line, e.g. "3 x $1,000 + DEV++".'),
  deadline_text: str('The submission deadline copied word for word from the page, including the time and timezone if shown.'),
  deadline_timezone_hint: str('Any page-wide note about timezones, e.g. "All times are in ET". Empty if none.'),
  registration_deadline_text: str('Separate registration deadline, word for word. Empty if none.'),
  eligibility_facts: eligibilityFactsSchema,
  submission_checklist: strArr('Every thing the entrant must hand in, short imperative items.'),
  judging_criteria: strArr('How entries are judged.'),
  sources: {
    type: 'array',
    description: 'Exact quotes from the page that back the deadline and eligibility claims.',
    items: { type: 'object', properties: { claim: { type: 'string' }, quote: { type: 'string' }, url: { type: 'string' } }, required: ['claim', 'quote'] },
  },
  confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  warnings: strArr('Anything the entrant should double check.'),
};

export const reportRequired = ['name', 'deadline_text', 'eligibility_facts', 'submission_checklist', 'sources', 'confidence'];

/** Extra fields the baseline agent had to work out itself. */
export const baselineExtraProperties = {
  deadline_utc: str('The deadline as an ISO 8601 UTC timestamp, e.g. 2026-12-28T07:59:00Z.'),
  deadline_in_user_timezone: str("The deadline in the user's timezone, human readable."),
  eligibility_verdict: { type: 'string', enum: ['eligible', 'ineligible', 'prizes_blocked', 'unclear'] },
  eligibility_reasons: strArr('Why.'),
};

/**
 * Let every optional field be null. Open-weight models send null for "nothing
 * here", and strict providers (Groq) refuse the whole call if the schema says
 * string, before our own argument repair ever sees it.
 */
export function allowNulls(schema) {
  if (schema?.type === 'array') return { ...schema, items: allowNulls(schema.items) };
  if (!schema?.properties) return schema;
  const required = new Set(schema.required || []);
  const properties = Object.fromEntries(
    Object.entries(schema.properties).map(([key, value]) => {
      const inner = allowNulls(value);
      if (required.has(key)) return [key, inner];
      return [key, { ...inner, type: [...new Set([inner.type, 'null'].flat())], ...(inner.enum ? { enum: [...inner.enum, null] } : {}) }];
    }),
  );
  return { ...schema, properties };
}

/** Drop nulls, so "null" and "left out" mean the same thing to the rest of the code. */
export function dropNulls(value) {
  if (Array.isArray(value)) return value.filter((v) => v !== null).map(dropNulls);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, dropNulls(v)]));
}

export function validateReport(r, { baseline = false } = {}) {
  const errors = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['The report must be a JSON object.'];
  const required = baseline ? [...reportRequired, 'deadline_utc', 'eligibility_verdict'] : reportRequired;
  for (const k of required) if (r[k] === undefined || r[k] === null || r[k] === '') errors.push(`Missing "${k}".`);
  if (r.submission_checklist !== undefined && !Array.isArray(r.submission_checklist)) errors.push('"submission_checklist" must be an array of strings.');
  if (r.sources !== undefined && !Array.isArray(r.sources)) errors.push('"sources" must be an array of {claim, quote}.');
  if (r.eligibility_facts && typeof r.eligibility_facts !== 'object') errors.push('"eligibility_facts" must be an object.');
  if (r.confidence && !['high', 'medium', 'low'].includes(r.confidence)) errors.push('"confidence" must be high, medium or low.');
  if (baseline && r.deadline_utc && Number.isNaN(Date.parse(r.deadline_utc))) errors.push('"deadline_utc" is not a valid ISO timestamp.');
  return errors;
}

export function submitReportTool({ baseline = false } = {}) {
  return {
    type: 'function',
    function: {
      name: 'submit_report',
      description: 'Hand back the finished report. Call this exactly once, when you have read enough of the page and its rules.',
      parameters: {
        type: 'object',
        properties: baseline ? { ...reportProperties, ...baselineExtraProperties } : reportProperties,
        required: baseline ? [...reportRequired, 'deadline_utc', 'eligibility_verdict'] : reportRequired,
      },
    },
  };
}
