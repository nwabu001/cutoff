// Synthetic hackathon pages with known answers, built to look like real
// challenge pages: heavy markup, inline app state, cookie banners, nav and
// footers, and the facts that matter buried in the middle. Every page and
// organizer here is made up for testing.

const NAV = ['Home', 'Hackathons', 'Challenges', 'Leaderboard', 'Community', 'Blog', 'Pricing', 'Docs', 'Careers', 'Log in', 'Sign up'];
const cls = 'flex items-center justify-between gap-4 px-6 py-3 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 transition-colors duration-150';

function appState(seed) {
  // Mimics the large serialized state blob many hackathon platforms inline.
  const items = [];
  for (let i = 0; i < 260; i++) {
    items.push({ id: `${seed}-${i}`, slug: `project-${seed}-${i}`, title: `Submission ${i}`, likes: (i * 37) % 211, tags: ['ai', 'web', 'tools'].slice(0, (i % 3) + 1), author: { handle: `builder${(i * 13) % 97}`, avatar: `/avatars/${(i * 7) % 50}.png` } });
  }
  return `<script id="__APP_STATE__" type="application/json">${JSON.stringify({ props: { pageProps: { gallery: items, flags: { beta: true, theme: 'light' } } } })}</script>`;
}

function shell({ title, seed, body, extraHead = '' }) {
  const nav = NAV.map((n) => `<li class="${cls}"><a class="${cls}" href="/${n.toLowerCase().replace(/\s+/g, '-')}">${n}</a></li>`).join('');
  const footer = Array.from({ length: 40 }, (_, i) => `<li class="${cls}"><a href="/footer/${i}">Footer link ${i}</a></li>`).join('');
  const styles = `<style>${Array.from({ length: 120 }, (_, i) => `.c${seed}-${i}{margin:${i % 7}px;padding:${i % 5}px;color:#${((i * 123457) % 0xffffff).toString(16).padStart(6, '0')}}`).join('')}</style>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><meta name="description" content="${title}">${styles}${extraHead}
<script>window.__analytics=${JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ e: `evt_${i}`, t: i * 1000 })))};</script></head>
<body class="${cls}"><div class="${cls}" id="cookie-banner"><p class="${cls}">We use cookies to improve your experience. <button>Accept all</button><button>Manage</button></p></div>
<header class="${cls}"><nav class="${cls}"><ul class="${cls}">${nav}</ul></nav></header>
<main class="${cls}"><div class="${cls}"><div class="${cls}">${body}</div></div></main>
<footer class="${cls}"><ul class="${cls}">${footer}</ul><p>© 2026 Example platform. All rights reserved.</p></footer>
${appState(seed)}</body></html>`;
}

const p = (t) => `<p class="${cls}">${t}</p>`;
const h = (t) => `<h2 class="${cls}">${t}</h2>`;
const ul = (items) => `<ul class="${cls}">${items.map((i) => `<li class="${cls}">${i}</li>`).join('')}</ul>`;
const filler = (n) => Array.from({ length: n }, (_, i) => p(`Builders from around the world shipped amazing projects last season. Highlight ${i + 1}: a team built a tool that people still use every day, with mentors on hand throughout the event.`)).join('');

/** @type {{ id: string, title: string, path: string, html: (base: string) => string, extra?: Record<string, (base: string) => string>, expect: { deadline_utc: string, verdict: string }, note: string }[]} */
export const FIXTURES = [
  {
    id: 'pst-close',
    title: 'Lighthouse Agents Challenge',
    path: '/lighthouse',
    note: 'Deadline in PST at the bottom of a long page.',
    expect: { deadline_utc: '2026-12-28T07:59:00Z', verdict: 'eligible' },
    html: () =>
      shell({
        title: 'Lighthouse Agents Challenge',
        seed: 1,
        body: [
          `<h1>Lighthouse Agents Challenge</h1>`,
          p('Build an agent that keeps a small open-source project healthy. Three winners get $1,000 USD each.'),
          filler(18),
          h('Prizes'),
          ul(['Three winners: $1,000 USD each', 'Exclusive badge for every valid entry']),
          h('Who can enter'),
          p('Open to developers worldwide who are 18 or older. You may enter solo or in a team of up to four.'),
          h('How to submit'),
          ul(['Publish a write-up post with the tag #lighthouse', 'Include a demo video or a working link', 'Link your public repository']),
          h('Judging'),
          ul(['Usefulness', 'Technical quality', 'Clarity of the write-up']),
          h('Timeline'),
          p('Challenge runs December 9 to December 27, 2026. Entries close December 27, 2026 at 11:59 PM PST. Winners announced January 7, 2027.'),
        ].join(''),
      }),
  },
  {
    id: 'aoe-students',
    title: 'Campus Build Week',
    path: '/campus-build-week',
    note: 'AoE deadline, students only.',
    expect: { deadline_utc: '2027-01-08T11:59:00Z', verdict: 'ineligible' },
    html: () =>
      shell({
        title: 'Campus Build Week',
        seed: 2,
        body: [
          `<h1>Campus Build Week</h1>`,
          p('A week-long online hackathon. $2,500 in cash prizes.'),
          filler(10),
          h('Eligibility'),
          p('Campus Build Week is open only to students currently enrolled in a university or high school. You must be at least 16 years old. Participants from all countries are welcome.'),
          h('Submission deadline'),
          p('Submit your project by January 7, 2027, 11:59 PM AoE (Anywhere on Earth).'),
          h('What to submit'),
          ul(['A project page on the hackathon platform', 'A 2-minute video', 'Source code link']),
          filler(6),
        ].join(''),
      }),
  },
  {
    id: 'rules-page',
    title: 'Open Voice Agents Hackathon',
    path: '/open-voice',
    note: 'Main page has no deadline; it is in the rules page, with a page-wide ET note and an excluded-country list.',
    expect: { deadline_utc: '2027-01-26T22:00:00Z', verdict: 'eligible' },
    html: (base) =>
      shell({
        title: 'Open Voice Agents Hackathon',
        seed: 3,
        body: [
          `<h1>Open Voice Agents Hackathon</h1>`,
          p('Build voice agents that people can call. $30,000 in prizes across five tracks.'),
          filler(14),
          h('Tracks'),
          ul(['Best customer support agent', 'Best accessibility agent', 'Best use of open models', 'Best developer tool', 'Community choice']),
          p(`Read the <a href="${base}/open-voice/official-rules">Official Rules</a> for dates, eligibility and judging.`),
          p(`<a href="${base}/login">Log in</a> · <a href="https://twitter.com/example">Follow us</a>`),
        ].join(''),
      }),
    extra: {
      '/open-voice/official-rules': () =>
        shell({
          title: 'Official Rules - Open Voice Agents Hackathon',
          seed: 4,
          body: [
            `<h1>Official Rules</h1>`,
            p('All dates and times in these rules are Eastern Time (ET).'),
            h('1. Submission period'),
            p('The submission period begins December 1, 2026 at 9:00 AM and ends January 26, 2027 at 5:00 PM.'),
            h('2. Eligibility'),
            p('Open to individuals who are at least 18 years old at the time of entry. Teams of up to 4 may enter; individuals may also enter alone.'),
            p('The hackathon is NOT open to residents of Cuba, Iran, North Korea, Syria, the Crimea region, or any other country under U.S. sanctions.'),
            h('3. Requirements'),
            ul(['Working voice agent reachable by phone or web', 'Demo video under 3 minutes', 'Public code repository', 'Short description of the project']),
            h('4. Judging criteria'),
            ul(['Technical implementation (40%)', 'Design and user experience (30%)', 'Potential impact (30%)']),
          ].join(''),
        }),
    },
  },
  {
    id: 'utc8-prizes',
    title: 'Privacy Chain Buildathon',
    path: '/privacy-chain',
    note: 'UTC+8 deadline; residents of some countries can join but cannot receive prizes.',
    expect: { deadline_utc: '2027-01-16T15:59:00Z', verdict: 'prizes_blocked' },
    html: () =>
      shell({
        title: 'Privacy Chain Buildathon',
        seed: 5,
        body: [
          `<h1>Privacy Chain Buildathon</h1>`,
          p('$65,000 prize pool for privacy-preserving apps.'),
          filler(12),
          h('Key dates'),
          ul(['Registration opens: Dec 10, 2026', 'Submission deadline: 16 Jan 2027 23:59 (UTC+8)', 'Demo day: Jan 30, 2027']),
          h('Participation'),
          p('Anyone aged 18+ can participate online, solo or in teams of up to 5.'),
          p('Due to payment restrictions, residents of Nigeria, Pakistan and Venezuela may participate but are not eligible to receive prize payouts.'),
          h('Submission'),
          ul(['GitHub repository', 'Deployed contract address', 'Pitch deck', 'Demo video']),
        ].join(''),
      }),
  },
  {
    id: 'in-person',
    title: 'Agents, Trust and Money Toronto',
    path: '/atm-toronto',
    note: 'In-person only, so an online-only builder cannot take part.',
    expect: { deadline_utc: '2027-02-28T22:00:00Z', verdict: 'ineligible' },
    html: () =>
      shell({
        title: 'Agents, Trust and Money Toronto',
        seed: 6,
        body: [
          `<h1>Agents, Trust &amp; Money</h1>`,
          p('An in-person hackathon in Toronto, Canada, February 21 to 28, 2027. Attendance at the venue is required; there is no remote track.'),
          filler(8),
          h('Final submissions'),
          p('Final submissions are due February 28, 2027 at 5:00 PM EST at the venue.'),
          h('Who can join'),
          p('Anyone 18 or older who can attend in Toronto.'),
        ].join(''),
      }),
  },
  {
    id: 'no-timezone',
    title: 'Tiny Tools Jam',
    path: '/tiny-tools',
    note: 'Date with no time and no timezone; the resolver must say what it assumed.',
    expect: { deadline_utc: '2027-03-01T23:59:00Z', verdict: 'eligible' },
    html: () =>
      shell({
        title: 'Tiny Tools Jam',
        seed: 7,
        body: [
          `<h1>Tiny Tools Jam</h1>`,
          p('Make the smallest useful developer tool you can. $1,000 prize.'),
          filler(6),
          p('Submit by March 1, 2027.'),
          p('Open to everyone worldwide aged 18 and over. Solo entries only.'),
          ul(['Submit a link to your tool', 'Add a README']),
        ].join(''),
      }),
  },
  {
    id: 'cet-range',
    title: 'Edge Vision Sprint',
    path: '/edge-vision',
    note: 'Deadline given as the end of a date range, in CET.',
    expect: { deadline_utc: '2027-01-16T22:59:00Z', verdict: 'eligible' },
    html: () =>
      shell({
        title: 'Edge Vision Sprint',
        seed: 8,
        extraHead: `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Event', name: 'Edge Vision Sprint', startDate: '2026-12-09', endDate: '2027-01-16' })}</script>`,
        body: [
          `<h1>Edge Vision Sprint</h1>`,
          p('Ship a vision agent that runs on a laptop. €5,000 in prizes.'),
          filler(10),
          h('When'),
          p('Dec 9, 2026 – Jan 16, 2027 (submissions close 11:59 PM CET on the last day).'),
          h('Who'),
          p('Open worldwide to people 18 and over. Solo or teams up to 3.'),
        ].join(''),
      }),
  },
];
