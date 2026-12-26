import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDsn } from '../src/config.js';
import { costUsd } from '../src/llm.js';
import { resolveDeadline, parseZone } from '../src/tools/deadline.js';
import { checkEligibility, withCountryRule } from '../src/tools/eligibility.js';
import { isPrivateAddress, validateUrl, fetchHtml } from '../src/tools/fetchPage.js';
import { extractPage, focusText, rankLinks } from '../src/tools/extract.js';
import { validateReport } from '../src/report.js';
import { cleanAnswer, searchChunks } from '../src/ask.js';
import { allowedPages } from '../src/tools/allowedPages.js';
import { cleanPastedText, linksInText } from '../src/tools/pastedText.js';
import { config } from '../src/config.js';

const ref = '2026-12-22T07:00:00Z';
const lagos = 'Africa/Lagos';
const utc = (t, hint) => resolveDeadline({ deadline_text: t, timezone_hint: hint, user_timezone: lagos, reference_iso: ref });

test('deadlines resolve to the right instant', () => {
  const cases = [
    ['December 27, 2026 at 11:59 PM PST', undefined, '2026-12-28T07:59:00Z'],
    ['Jan 7 11:59pm AoE', undefined, '2027-01-08T11:59:00Z'],
    ['16 Jan 2027 23:59 (UTC+8)', undefined, '2027-01-16T15:59:00Z'],
    ['January 26, 2027 at 5:00 PM', 'All dates and times are Eastern Time (ET).', '2027-01-26T22:00:00Z'],
    ['Dec 9, 2026 – Jan 16, 2027 (submissions close 11:59 PM CET on the last day)', undefined, '2027-01-16T22:59:00Z'],
    ['February 28, 2027 at 5:00 PM EST', undefined, '2027-02-28T22:00:00Z'],
    ['July 4, 2027 17:00 PT', undefined, '2027-07-05T00:00:00Z'],
    ['14 January 2027, 23:59 (GMT+1)', undefined, '2027-01-14T22:59:00Z'],
    ['5 Feb 2027 12:00', 'Times are Europe/Berlin', '2027-02-05T11:00:00Z'],
    ['March 1, 2027 at 9:00 AM WAT', undefined, '2027-03-01T08:00:00Z'],
    ['2027-01-15 23:59 IST', undefined, '2027-01-15T18:29:00Z'],
  ];
  for (const [text, hint, want] of cases) assert.equal(utc(text, hint).deadline_utc, want, text);
});

test('deadline notes say what was assumed', () => {
  const r = utc('Submit by March 1, 2027.');
  assert.equal(r.deadline_utc, '2027-03-01T23:59:00Z');
  assert.equal(r.zone_source, 'assumed');
  assert.equal(r.time_of_day_given, false);
  assert.ok(r.notes.length >= 2);
  assert.equal(utc('no date here').ok, false);
  assert.equal(utc('Dec 27, 2026 11:59 PM PST').in_user_zone.startsWith('Mon 28 Dec 2026, 08:59'), true);
  assert.equal(utc('July 4, 2026 17:00 PT').status, 'closed');
  assert.equal(parseZone('Anywhere on Earth').label, 'AoE');
});

const nigeria = { country: 'Nigeria', age: 30, is_student: false, online_only: true, team_mode: 'solo' };

test('eligibility verdicts', () => {
  assert.equal(checkEligibility({ min_age: 18, allowed_countries: ['worldwide'], format: 'online' }, nigeria).verdict, 'eligible');
  assert.equal(checkEligibility({ students_only: true, format: 'online' }, nigeria).verdict, 'ineligible');
  assert.equal(checkEligibility({ format: 'online', prize_excluded_countries: ['Nigeria', 'Pakistan'] }, nigeria).verdict, 'prizes_blocked');
  const usPrizes = { format: 'online', allowed_countries: ['worldwide'], prize_allowed_countries: ['U.S.'] };
  assert.equal(checkEligibility(usPrizes, nigeria).verdict, 'prizes_blocked');
  assert.equal(checkEligibility(usPrizes, { ...nigeria, country: 'United States' }).verdict, 'eligible');
  assert.equal(checkEligibility({ ...usPrizes, prize_allowed_countries: ['worldwide'] }, nigeria).verdict, 'eligible');
  assert.equal(checkEligibility({ format: 'online', prize_allowed_countries: ['U.S.'] }, { age: 30 }).verdict, 'unclear');
  assert.equal(checkEligibility({ format: 'in_person', location: 'Toronto' }, nigeria).verdict, 'ineligible');
  assert.equal(checkEligibility({ format: 'online', excluded_countries: ['Cuba', 'Iran', 'North Korea'] }, nigeria).verdict, 'eligible');
  assert.equal(checkEligibility({ format: 'online', allowed_countries: ['US', 'Canada'] }, nigeria).verdict, 'ineligible');
  assert.equal(checkEligibility({ format: 'online', allowed_countries: ['USA'] }, { ...nigeria, country: 'United States' }).verdict, 'eligible');
  assert.equal(checkEligibility({ format: 'online', min_age: 13, max_age: 18 }, nigeria).verdict, 'ineligible');
  assert.equal(checkEligibility({ format: 'online', solo_allowed: false }, nigeria).verdict, 'ineligible');
  assert.equal(checkEligibility({ format: 'online', allowed_countries: ['Africa'] }, nigeria).verdict, 'eligible');
  assert.equal(checkEligibility({ format: 'online', min_age: 18 }, { country: 'Nigeria' }).verdict, 'unclear');
});

test('it never claims a country list the rules do not have', () => {
  const texts = (facts, p = nigeria) => checkEligibility(facts, p).reasons.map((r) => r.text).join(' ');
  assert.doesNotMatch(texts({ allowed_countries: ['worldwide'], format: 'online' }), /list of allowed/);
  assert.match(texts({ allowed_countries: ['worldwide'], format: 'online' }), /No country limit found/);
  assert.match(texts({ allowed_countries: ['Nigeria', 'Ghana'], format: 'online' }), /Nigeria is on the list of allowed countries/);
});

test('a rule that points at a country list elsewhere is shown, not skipped', () => {
  // Word for word from the DrivenData page on 26 Dec 2026.
  const rule = 'Foreign nationals who are citizens of FAR 52.225-5 Designated Countries can participate, and can join a winning team if they work for, or study at, an eligible U.S. organization, but they cannot receive prize money themselves.';
  const pages = [{ text: `## Prize eligibility\nFederal grantees and contractors can participate. ${rule} See the full eligibility rules for details.` }];
  const facts = withCountryRule({ allowed_countries: ['worldwide'], prize_allowed_countries: ['United States'], format: 'online' }, pages);
  const out = checkEligibility(facts, nigeria);
  assert.equal(out.verdict, 'prizes_blocked');
  assert.doesNotMatch(out.summary, /You can enter/);
  assert.ok(out.reasons.some((r) => r.ok === null && r.text.includes(rule)));
  assert.equal(checkEligibility(withCountryRule({ format: 'online' }, pages), nigeria).verdict, 'unclear');
  assert.equal(checkEligibility(withCountryRule({ format: 'online' }, pages), { age: 30 }).verdict, 'unclear');
  assert.equal(checkEligibility(facts, { ...nigeria, country: 'United States' }).verdict, 'eligible');
  // A page without such a rule, or with its countries named, is left as it was.
  assert.equal(checkEligibility(withCountryRule({ allowed_countries: ['worldwide'], format: 'online' }, [{ text: 'Open worldwide.' }]), nigeria).verdict, 'eligible');
  const listed = { allowed_countries: ['Nigeria'], format: 'online' };
  assert.equal(withCountryRule(listed, pages), listed);
});

test('a rule the profile already settles does not make the verdict unclear', () => {
  const me = { country: 'Nigeria', age: 30, online_only: true, team_mode: 'solo' };
  const verdict = (point, profile = me) => checkEligibility({ format: 'online', allowed_countries: ['worldwide'], unclear_points: [point] }, profile).verdict;
  // Word for word from live runs on 26 Dec 2026.
  const language = 'Non-English submissions are eligible for a completion badge but not eligible for prizes';
  const majority = 'Eligibility requires entrant to be at least the age of majority in their country, but exact age not specified';
  assert.equal(verdict(language), 'eligible');
  assert.equal(verdict(majority), 'eligible');
  assert.ok(checkEligibility({ unclear_points: [language] }, me).reasons.some((r) => r.text.includes(language)), 'the rule is still shown');
  // Anything the profile does not settle stays unclear.
  assert.equal(verdict(majority, { ...me, age: 19 }), 'unclear');
  assert.equal(verdict(majority, { ...me, age: undefined }), 'unclear');
  assert.equal(verdict('Above the age of majority; excluded countries are not listed'), 'unclear');
  assert.equal(verdict('Non-English speaking countries may have other rules'), 'unclear');
  assert.equal(verdict('Excluded countries not listed (standard exceptions only mentioned)'), 'unclear');
  // It never turns a refusal into a yes.
  assert.equal(checkEligibility({ format: 'online', excluded_countries: ['Nigeria'], unclear_points: [language] }, me).verdict, 'ineligible');
});

test('private and odd addresses are blocked', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.1.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '104.16.0.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
  assert.throws(() => validateUrl('ftp://example.com'));
  assert.throws(() => validateUrl('http://user:pw@example.com'));
  assert.throws(() => validateUrl('http://localhost/'));
  assert.throws(() => validateUrl('http://example.com:8080/'));
  assert.throws(() => validateUrl('not a url'));
  const prev = config.fetch.allowPrivateHosts;
  config.fetch.allowPrivateHosts = false;
  await assert.rejects(fetchHtml('http://127.0.0.1/'), /Private addresses/);
  await assert.rejects(fetchHtml('http://169.254.169.254/latest/meta-data/'), /Private addresses/);
  config.fetch.allowPrivateHosts = prev;
});

test('extraction drops page chrome and keeps the facts', () => {
  const html = `<html><head><title>T</title><script type="application/ld+json">{"@type":"Event","endDate":"2027-01-16"}</script><style>.a{}</style></head>
  <body><nav><a href="/home">Home</a></nav><div id="cookie-consent">We use cookies</div>
  <main><h1>Big Hack</h1><p>Deadline: <time datetime="2027-01-16T23:59:00Z">Jan 16</time></p>
  <a href="/rules">Official rules</a><a href="https://twitter.com/x">Tweet</a></main><footer>© 2026</footer><script>var x=1</script></body></html>`;
  const ex = extractPage(html, 'https://hack.example.com/');
  assert.equal(ex.title, 'T');
  assert.ok(ex.text.includes('## Big Hack'));
  assert.ok(!ex.text.includes('Home'));
  assert.ok(!ex.text.includes('cookies'));
  assert.ok(!ex.text.includes('©'));
  assert.ok(!ex.text.includes('var x'));
  assert.deepEqual(ex.jsonLdDates, ['endDate: 2027-01-16']);
  assert.equal(ex.timeTags[0], 'Jan 16 -> 2027-01-16T23:59:00Z');
  assert.deepEqual(rankLinks(ex.links, 'https://hack.example.com/').map((l) => l.href), ['https://hack.example.com/rules']);
});

test('focusText keeps the deadline paragraph inside the budget', () => {
  const filler = Array.from({ length: 200 }, (_, i) => `Story ${i} about last year's winners and their great projects.`).join('\n');
  const text = `## Intro\nWelcome.\n${filler}\n## Dates\nSubmissions close January 7, 2027 at 11:59 PM PST.\n${filler}`;
  const out = focusText(text, 2000);
  assert.ok(out.truncated);
  assert.ok(out.text.length <= 2100);
  assert.ok(out.text.includes('Submissions close January 7, 2027'));
});

test('report validation', () => {
  assert.deepEqual(validateReport({ name: 'x', deadline_text: 'y', eligibility_facts: {}, submission_checklist: [], sources: [], confidence: 'high' }), []);
  assert.ok(validateReport({ name: 'x' }).length > 3);
  assert.ok(validateReport({ name: 'x', deadline_text: 'y', eligibility_facts: {}, submission_checklist: [], sources: [], confidence: 'high' }, { baseline: true }).some((e) => e.includes('deadline_utc')));
  assert.ok(validateReport([]).length);
});

test('follow-up search finds passages', () => {
  const hits = searchChunks('a\nb\nTeams of up to 4 members may enter.\nc\nd', 'team members size');
  assert.ok(hits[0].includes('Teams of up to 4'));
});

test('allowed pages: the given link and what it links to, nothing else', () => {
  const a = allowedPages('https://www.example.com/hack/');
  assert.ok(a.has('http://example.com/hack#top'));
  assert.equal(a.has('https://example.com/hack/rules'), false);
  assert.equal(a.has('https://r.jina.ai/https://www.example.com/hack/'), false);
  assert.equal(a.has('https://example.com.evil.test/hack'), false);
  assert.equal(a.has('not a url'), false);
  a.add(['https://example.com/hack/rules', 'not a url']);
  assert.ok(a.has('https://example.com/hack/rules/'));
  assert.equal(a.has('also not a url'), false);
});

test('pasted text: one huge line keeps its deadline after trimming', () => {
  const text = cleanPastedText(`${'About our lovely sponsors and friends. '.repeat(900)}Submissions close January 25, 2027 at 5:00 PM PT. ${'More words here. '.repeat(900)}`);
  assert.ok(text.split('\n').every((l) => l.length <= 600));
  const focused = focusText(text, 5000);
  assert.ok(focused.text.length <= 5000);
  assert.match(focused.text, /Submissions close January 25, 2027/);
  assert.equal(cleanPastedText({}), '');
  assert.deepEqual(linksInText('See https://a.test/rules. Also (https://b.test/x)'), ['https://a.test/rules', 'https://b.test/x']);
});

test('a badly pasted Sentry DSN counts as not set', () => {
  assert.equal(cleanDsn(' https://abc@o1.ingest.sentry.io/2 '), 'https://abc@o1.ingest.sentry.io/2');
  assert.equal(cleanDsn('//abc@o1.ingest.sentry.io/2'), '');
  assert.equal(cleanDsn(''), '');
});

test('cached input tokens are priced at the cached rate', () => {
  assert.equal(costUsd(1_000_000, 0).toFixed(2), '0.33');
  assert.equal(costUsd(1_000_000, 0, 1_000_000).toFixed(2), '0.17');
  assert.equal(costUsd(1_000_000, 1_000_000, 500_000).toFixed(2), '0.96');
});

test('focusText drops repeated rules and keeps the eligibility section', () => {
  const filler = Array.from({ length: 30 }, (_, i) => `## Terms ${i}\nWinners must follow submission rule ${i} and all prize terms, or the prize may be given to another team member. ${'x'.repeat(300)}`).join('\n');
  const eligibility = '## Eligibility Restrictions\nCash prizes go only to U.S. citizens and permanent residents.';
  const seen = new Set();
  const first = focusText(`Intro\n${filler}\n${filler}\n${eligibility}`, 4000, seen);
  assert.match(first.text, /Cash prizes go only to U\.S\. citizens/);
  const longLines = first.text.split('\n').filter((l) => l.length > 60);
  assert.equal(new Set(longLines).size, longLines.length, 'nothing is sent twice');
  const second = focusText(`Rules\n${filler}\n${filler}`, 4000, seen);
  assert.ok(!longLines.some((l) => second.text.includes(l)), 'nothing from the first page is sent again');
});

test('follow-up answers lose the model\'s own citation marks', () => {
  assert.equal(cleanAnswer('Teams of up to four【0†L1-L4】. Solo is fine.'), 'Teams of up to four. Solo is fine.');
  assert.equal(cleanAnswer(null), '');
});
