// Deterministic eligibility check. The model reads the rules and reports facts;
// this function compares those facts with the user's profile, so a verdict is
// always traceable to a specific rule.

const ALIASES = {
  'united states': ['us', 'usa', 'u.s.', 'u.s.a.', 'united states of america', 'america'],
  'united kingdom': ['uk', 'u.k.', 'great britain', 'britain', 'england'],
  'united arab emirates': ['uae'],
  nigeria: ['ng', 'federal republic of nigeria'],
  india: ['in', 'bharat'],
  'south korea': ['korea', 'republic of korea'],
  'russia': ['russian federation'],
  'iran': ['islamic republic of iran'],
  'north korea': ['dprk', "democratic people's republic of korea"],
  'syria': ['syrian arab republic'],
  'cuba': [],
  'european union': ['eu'],
};

export function normCountry(c) {
  const s = String(c || '').toLowerCase().replace(/[^a-z.' ]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [name, list] of Object.entries(ALIASES)) if (s === name || list.includes(s)) return name;
  return s;
}

const EU = ['austria', 'belgium', 'bulgaria', 'croatia', 'cyprus', 'czechia', 'denmark', 'estonia', 'finland', 'france', 'germany', 'greece', 'hungary', 'ireland', 'italy', 'latvia', 'lithuania', 'luxembourg', 'malta', 'netherlands', 'poland', 'portugal', 'romania', 'slovakia', 'slovenia', 'spain', 'sweden'];
const AFRICA = ['nigeria', 'ghana', 'kenya', 'south africa', 'egypt', 'ethiopia', 'tanzania', 'uganda', 'rwanda', 'morocco', 'algeria', 'tunisia', 'senegal', 'cameroon', "cote d'ivoire", 'zambia', 'zimbabwe', 'botswana', 'namibia', 'malawi', 'mozambique', 'angola', 'benin', 'togo', 'sierra leone', 'liberia', 'gambia', 'mali', 'niger', 'burkina faso', 'sudan', 'somalia', 'libya'];

const WORLDWIDE = ['worldwide', 'global', 'all countries', 'everyone', 'anywhere'];
const isWorldwide = (list) => (list || []).some((c) => WORLDWIDE.includes(normCountry(c)));

// "Citizens of Designated Countries can participate" points at a list kept somewhere else.
const LIST_ELSEWHERE = /\b(?:designated|eligible|approved|qualifying) countr(?:y|ies)\b/i;

/**
 * Add the page's own sentence about a country list it does not spell out, so
 * the verdict cannot say "you can enter" about a rule nobody checked.
 */
export function withCountryRule(facts = {}, pages = []) {
  const named = (facts.allowed_countries || []).filter((c) => !LIST_ELSEWHERE.test(c));
  if (named.length && !isWorldwide(named)) return facts;
  for (const page of pages) {
    const line = String(page.text || '').split('\n').find((l) => LIST_ELSEWHERE.test(l));
    if (!line) continue;
    const sentence = line.split(/(?<=[.!?])\s+(?=[A-Z])/).find((s) => LIST_ELSEWHERE.test(s)) || line;
    return { ...facts, allowed_countries: named, country_rule: sentence.trim().slice(0, 300) };
  }
  return facts;
}

function inList(country, list) {
  const c = normCountry(country);
  return (list || []).some((raw) => {
    const x = normCountry(raw);
    if (!x) return false;
    if (x === c) return true;
    if (WORLDWIDE.includes(x)) return true;
    if (x === 'european union' || x === 'europe') return EU.includes(c);
    if (x === 'africa') return AFRICA.includes(c);
    return false;
  });
}

// The age of majority is 21 or lower everywhere, so a rule that only names it is settled from 21 up.
const HIGHEST_AGE_OF_MAJORITY = 21;
// A point that also mentions one of these may hide a second rule, so it stays unclear.
const OTHER_RULE = /exclu|prohibit|sanction|citizen|student|employ|visa|invit|\bprior\b/i;

/** The model sometimes lists a rule as unclear when the profile, or the entry's language, already settles it. */
function settledPoint(point, age) {
  if (OTHER_RULE.test(point)) return null;
  if (/age of majority|legal age/i.test(point)) return age >= HIGHEST_AGE_OF_MAJORITY ? `You are over the age of majority: ${point}` : null;
  if (/\bnon[- ]english\b/i.test(point)) return /countr|resid|\bage\b/i.test(point) ? null : `Fine if your entry is in English: ${point}`;
  return null;
}

/**
 * @param {object} facts what the rules say, as read by the agent
 * @param {{ country?: string, age?: number, is_student?: boolean, online_only?: boolean, team_mode?: 'solo'|'team' }} profile
 */
export function checkEligibility(facts = {}, profile = {}) {
  const reasons = [];
  let blocked = false;
  let prizesBlocked = false;
  let unclear = false;
  let countryUnchecked = false;
  const add = (ok, text) => reasons.push({ ok, text });

  const age = Number(profile.age);
  if (facts.min_age != null && Number.isFinite(Number(facts.min_age))) {
    if (!Number.isFinite(age)) {
      unclear = true;
      add(null, `You must be at least ${facts.min_age}. Add your age to your profile to check this.`);
    } else if (age < Number(facts.min_age)) {
      blocked = true;
      add(false, `You must be at least ${facts.min_age}.`);
    } else add(true, `Age ${facts.min_age}+ is fine.`);
  }
  if (facts.max_age != null && Number.isFinite(Number(facts.max_age)) && Number.isFinite(age)) {
    if (age > Number(facts.max_age)) {
      blocked = true;
      add(false, `It is only for people aged ${facts.max_age} or younger.`);
    } else add(true, `Within the age limit of ${facts.max_age}.`);
  }

  if (facts.students_only === true) {
    if (profile.is_student === false) {
      blocked = true;
      add(false, 'It is only open to students.');
    } else if (profile.is_student === true) add(true, 'Open to students, and you are one.');
    else {
      unclear = true;
      add(null, 'It is only open to students. Set your student status to check this.');
    }
  }

  const country = profile.country;
  if (country) {
    if (Array.isArray(facts.excluded_countries) && inList(country, facts.excluded_countries)) {
      blocked = true;
      add(false, `People in ${country} cannot enter.`);
    } else if (Array.isArray(facts.allowed_countries) && facts.allowed_countries.length) {
      if (isWorldwide(facts.allowed_countries)) {
        // Nothing to say when a sentence on the page points at a country list: that is added below.
        if (!facts.country_rule) add(true, 'No country limit found on the pages Cutoff read.');
      } else if (inList(country, facts.allowed_countries)) add(true, `${country} is on the list of allowed countries.`);
      else {
        blocked = true;
        add(false, `Only open to: ${facts.allowed_countries.slice(0, 8).join(', ')}.`);
      }
    } else if (facts.excluded_countries?.length) add(true, `${country} is not on the excluded list.`);

    // Someone who can win can also enter.
    if (facts.country_rule && !(facts.prize_allowed_countries?.length && inList(country, facts.prize_allowed_countries))) {
      unclear = true;
      countryUnchecked = true;
      add(null, `Check that ${country} is on the list this rule means: "${facts.country_rule}"`);
    }

    if (Array.isArray(facts.prize_excluded_countries) && inList(country, facts.prize_excluded_countries)) {
      prizesBlocked = true;
      add(false, `You can take part, but people in ${country} cannot receive prizes.`);
    } else if (facts.prize_allowed_countries?.length && !inList(country, facts.prize_allowed_countries)) {
      prizesBlocked = true;
      add(false, `Prizes are only for citizens or residents of: ${facts.prize_allowed_countries.slice(0, 8).join(', ')}.`);
    }
  } else if ([facts.allowed_countries, facts.excluded_countries, facts.prize_excluded_countries, facts.prize_allowed_countries, facts.country_rule].some((list) => list?.length)) {
    unclear = true;
    add(null, 'Country rules apply. Add your country to your profile to check them.');
  }

  if (facts.format === 'in_person' && profile.online_only !== false) {
    blocked = true;
    add(false, `It is in person${facts.location ? ` in ${facts.location}` : ''}, and your profile says online only.`);
  } else if (facts.format === 'online') add(true, 'It runs online.');
  else if (facts.format === 'hybrid') add(true, 'It is hybrid, so you can take part online.');

  if (profile.team_mode === 'solo' && facts.solo_allowed === false) {
    blocked = true;
    add(false, 'Solo entries are not allowed; you need a team.');
  } else if (facts.solo_allowed === true && profile.team_mode === 'solo') add(true, 'Solo entries are allowed.');

  if (facts.paid_entry === true) {
    unclear = true;
    add(null, 'Entering costs money. Decide whether it is worth it.');
  }
  for (const point of (facts.unclear_points || []).slice(0, 3)) {
    const settled = settledPoint(String(point), age);
    if (settled) add(true, settled);
    else {
      unclear = true;
      add(null, `Unclear in the rules: ${point}`);
    }
  }

  const verdict = blocked ? 'ineligible' : prizesBlocked ? 'prizes_blocked' : unclear || !reasons.length ? 'unclear' : 'eligible';
  const summary = {
    eligible: 'You can enter.',
    ineligible: 'You cannot enter.',
    prizes_blocked: 'You can enter but cannot win prizes.',
    unclear: 'Probably fine, but check the points marked below.',
  }[verdict];
  if (verdict === 'prizes_blocked' && countryUnchecked) return { verdict, summary: 'You cannot win prizes. Check below whether you can enter at all.', reasons };
  return { verdict, summary, reasons };
}
