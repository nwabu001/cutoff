// Deterministic deadline resolver. Models are bad at timezone arithmetic, so
// the agent hands the exact deadline phrase to this function instead.
import * as chrono from 'chrono-node';
import { DateTime, FixedOffsetZone, IANAZone } from 'luxon';

// Abbreviations that name a fixed offset mean exactly that offset all year.
// Region names ("PT", "ET") follow daylight saving through their IANA zone.
const ZONES = {
  AOE: -12 * 60, 'ANYWHERE ON EARTH': -12 * 60,
  HST: -10 * 60, AKST: -9 * 60, AKDT: -8 * 60,
  PST: -8 * 60, PDT: -7 * 60, PT: 'America/Los_Angeles', PACIFIC: 'America/Los_Angeles',
  MST: -7 * 60, MDT: -6 * 60, MT: 'America/Denver',
  CST: -6 * 60, CDT: -5 * 60, CT: 'America/Chicago', CENTRAL: 'America/Chicago',
  EST: -5 * 60, EDT: -4 * 60, ET: 'America/New_York', EASTERN: 'America/New_York',
  BRT: -3 * 60, ART: -3 * 60,
  UTC: 0, GMT: 0, Z: 0, UT: 0,
  WET: 0, BST: 60, IST_IRELAND: 60, WAT: 60, CET: 60, CEST: 120, EET: 120, EEST: 180, SAST: 120, CAT: 120,
  EAT: 180, MSK: 180, GST: 240, PKT: 300, IST: 330, NPT: 345, BDT: 360, ICT: 420, WIB: 420,
  SGT: 480, HKT: 480, PHT: 480, AWST: 480, CST_CHINA: 480, BJT: 480,
  JST: 540, KST: 540, ACST: 570, AEST: 600, AEDT: 660, NZST: 720, NZDT: 780,
};

const ZONE_RE = new RegExp(
  String.raw`\(?\b(?:(UTC|GMT)\s*([+-−])\s*(\d{1,2})(?::?(\d{2}))?|(anywhere on earth|${Object.keys(ZONES)
    .filter((k) => !k.includes('_') && k !== 'ANYWHERE ON EARTH')
    .sort((a, b) => b.length - a.length)
    .join('|')}))\b\)?`,
  'i',
);

const IANA_RE = /\b([A-Z][a-z]+(?:_[A-Z][a-z]+)?\/[A-Z][A-Za-z_]+(?:\/[A-Z][A-Za-z_]+)?)\b/;

export function parseZone(str) {
  if (!str) return null;
  const s = String(str).trim();
  const iana = s.match(IANA_RE);
  if (iana && IANAZone.isValidZone(iana[1])) return { zone: IANAZone.create(iana[1]), label: iana[1], match: iana[0] };
  const m = s.match(ZONE_RE);
  if (!m) return null;
  if (m[1]) {
    const sign = m[2] === '-' || m[2] === '−' ? -1 : 1;
    const minutes = sign * (Number(m[3]) * 60 + Number(m[4] || 0));
    return { zone: FixedOffsetZone.instance(minutes), label: `${m[1].toUpperCase()}${sign > 0 ? '+' : '-'}${m[3]}${m[4] ? `:${m[4]}` : ''}`, match: m[0] };
  }
  const key = m[5].toUpperCase();
  const z = ZONES[key];
  if (z === undefined) return null;
  const zone = typeof z === 'string' ? IANAZone.create(z) : FixedOffsetZone.instance(z);
  return { zone, label: key === 'ANYWHERE ON EARTH' || key === 'AOE' ? 'AoE' : key, match: m[0] };
}

export function formatLocal(dt, zoneName) {
  const city = zoneName === 'UTC' ? 'UTC' : zoneName.split('/').pop().replace(/_/g, ' ');
  return `${dt.toFormat('ccc d LLL yyyy, HH:mm')} ${city === 'UTC' ? 'UTC' : `${city} time`} (${dt.toFormat('ZZZZ')})`;
}

/**
 * @param {{ deadline_text: string, timezone_hint?: string, user_timezone?: string, reference_iso?: string }} input
 */
export function resolveDeadline(input) {
  const text = String(input.deadline_text || '').trim();
  if (!text) return { ok: false, error: 'deadline_text is empty. Pass the exact deadline phrase from the page.' };
  const userZoneName = input.user_timezone && IANAZone.isValidZone(input.user_timezone) ? input.user_timezone : 'UTC';
  const reference = input.reference_iso ? DateTime.fromISO(input.reference_iso, { zone: 'utc' }) : DateTime.utc();

  const notes = [];
  let zoneInfo = parseZone(text);
  let zoneSource = 'page text';
  if (!zoneInfo && input.timezone_hint) {
    zoneInfo = parseZone(input.timezone_hint);
    zoneSource = 'page timezone note';
  }
  if (!zoneInfo) {
    zoneInfo = { zone: FixedOffsetZone.utcInstance, label: 'UTC', match: '' };
    zoneSource = 'assumed';
    notes.push('The page gives no timezone for this deadline, so UTC was assumed. Check the rules or ask the organizers.');
  }

  const cleaned = zoneInfo.match ? text.replace(zoneInfo.match, ' ') : text;
  const refInZone = reference.setZone(zoneInfo.zone);
  const results = chrono.parse(cleaned, { instant: refInZone.toJSDate(), timezone: 0 }, { forwardDate: true });
  if (!results.length) return { ok: false, error: `Could not find a date in "${text}". Pass the exact phrase that contains the date.` };

  // The deadline is the last real date in the phrase; for ranges ("Dec 9 - Dec 27") it is the end.
  const dated = results.filter((r) => /\d/.test(r.text) && ((r.end || r.start).isCertain('day') || (r.end || r.start).isCertain('month')));
  if (!dated.length) return { ok: false, error: `Could not find a calendar date in "${text}". Pass the exact phrase that contains the date.` };
  const chosen = dated[dated.length - 1];
  const comp = chosen.end || chosen.start;
  const year = comp.get('year');
  const month = comp.get('month');
  const day = comp.get('day');
  let hour = comp.get('hour');
  let minute = comp.get('minute');
  let timeKnown = comp.isCertain('hour');
  if (!timeKnown) {
    // "Dec 9 - Jan 16 (closes 11:59 PM on the last day)": the time can sit apart from the date.
    const timeOnly = results.find((r) => r !== chosen && r.start.isCertain('hour') && !r.start.isCertain('day'));
    if (timeOnly) {
      hour = timeOnly.start.get('hour');
      minute = timeOnly.start.get('minute');
      timeKnown = true;
    }
  }
  if (!timeKnown) {
    hour = 23;
    minute = 59;
    notes.push('No time of day was given, so the end of that day (23:59) was used.');
  }
  if (!comp.isCertain('year')) notes.push(`No year was given, so ${year} was assumed.`);

  const deadline = DateTime.fromObject({ year, month, day, hour, minute: minute ?? 0, second: 0 }, { zone: zoneInfo.zone });
  if (!deadline.isValid) return { ok: false, error: `The date in "${text}" is not valid.` };

  const local = deadline.setZone(userZoneName);
  const hoursLeft = Math.round(deadline.diff(reference, 'hours').hours * 10) / 10;
  return {
    ok: true,
    deadline_utc: deadline.toUTC().toISO({ suppressMilliseconds: true }),
    source_zone: zoneInfo.label,
    zone_source: zoneSource,
    in_source_zone: deadline.toFormat("ccc d LLL yyyy, HH:mm '(" + zoneInfo.label + ")'"),
    user_timezone: userZoneName,
    in_user_zone: formatLocal(local, userZoneName),
    user_zone_iso: local.toISO({ suppressMilliseconds: true }),
    hours_left: hoursLeft,
    status: hoursLeft < 0 ? 'closed' : hoursLeft < 48 ? 'closing_soon' : 'open',
    time_of_day_given: timeKnown,
    notes,
  };
}
