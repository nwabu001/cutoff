<p align="center"><img src="public/og.png" alt="Cutoff: the real hackathon deadline, in your timezone" width="720"></p>

# Cutoff

**Cutoff tells builders the real deadline of any hackathon in their own timezone, whether they can enter, and what to submit, from one pasted link.** It is an AI agent traced end to end with Sentry Agent Tracing, and it was built for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02) on DEV.

[Live app](https://cutoff-app.onrender.com) (no login) · [Write-up on DEV](https://dev.to/nsol/a-website-blocked-my-ai-agent-it-went-through-a-public-proxy-and-never-told-me-1km5) · [Two-minute video](https://www.youtube.com/watch?v=kmMTaje_Ya4)

## The problem

"Entries close December 27, 2026 at 11:59 PM PST" is Monday morning in Nigeria. "AoE" is twelve hours behind UTC. Eligibility hides on a separate rules page, and "students only" or "residents of X cannot receive prizes" shows up after the project is built. People who enter a lot of hackathons can lose entries to this.

## What it does

1. **Reads the page and its rules.** It fetches the link, drops menus, cookie banners and app code, and follows the official rules link when the facts aren't on the main page.
2. **Never guesses a timezone.** The exact deadline phrase goes to a date engine (PST, PT, ET, AoE, UTC+8, IANA zones, date ranges, missing years), never to the model. Every assumption is shown.
3. **Checks eligibility against your profile.** Age, student-only, allowed and excluded countries, prize restrictions, in-person only, solo or team. Each verdict shows the rule behind it.
4. **Gives you the checklist.** What to submit and how it's judged, with exact quotes from the page.
5. **Keeps a queue.** Saved hackathons sort by deadline and export to your calendar with 1-day and 3-hour reminders.
6. **Answers follow-ups** ("can I reuse old code?") from the page itself, with the rule quoted.
7. **Respects a site that says no.** Some sites refuse automated readers. Cutoff says so and lets you paste the page's text instead. It never goes through another site to get the page.
8. **Shows its work live.** Every model call and tool call streams in with latency, tokens and cost.

No sign-up. Open the app, press one of the sample links, and watch the agent work until the report arrives.

## How Sentry is used

Sentry is how the agent was debugged and improved, not an add-on.

| Layer | Span | Where |
|---|---|---|
| Each agent run | `gen_ai.invoke_agent` (`cutoff-scout`, `cutoff-followup`) with totals, verdict and deadline | `src/tracing.js`, `src/agent.js` |
| Each model call | `gen_ai.chat` with model, input and output tokens, messages | automatic, `Sentry.openAIIntegration` |
| Each tool call | `gen_ai.execute_tool` with arguments, result and Cutoff's own attributes (`cutoff.chars_sent_to_model`, `cutoff.tool_args_repaired`, `cutoff.duplicate_fetch` …) | `src/tracing.js` |
| Conversations | one `setConversationId()` per scout run and its follow-ups | `src/agent.js`, `src/ask.js` |

The first version of the agent is kept as `CUTOFF_STRATEGY=baseline`, and every span carries `cutoff.strategy`, so the two versions can be compared in the same Sentry dashboards. `npm run bench` runs both on seven test pages with known answers and prints accuracy, tokens, latency and cost.

| | Baseline (first version) | Optimized |
|---|---|---|
| Page sent to the model | Raw HTML, first 40,000 characters | Readable text ranked toward dates, eligibility, prizes and submission (≤ 9,000 chars) plus rules links |
| Deadline maths | The model converts timezones | `resolve_deadline` tool, re-checked by the server |
| Eligibility | The model decides | The model reports facts, `check_eligibility` decides |
| Broken tool calls | End the run | Repaired, or sent back to the model as an error, also when the provider refuses them |
| Pages it may open | The link you gave and links found on pages it read | The same |
| Linked pages it could not open | Not mentioned | Named in the report, and confidence is lowered |
| Loops | 12 steps, refetches allowed | 8 steps, 3 fetches; repeat fetches move the run to a clean, report-only request; a run that still has no report returns a partial one that names what is missing |
| Independent tools | One after another | In parallel |

## Run it in three commands

```bash
npm install
cp .env.example .env    # add LLM_API_KEY (Groq) and SENTRY_DSN
npm run dev             # http://localhost:3000
```

Checks: `npm test` (42 tests: unit, agent, Sentry spans, API, the web page driven like a user, and the demo path three times), `npm run lint`, `npm run e2e -- <url of a running app>`, `npm run bench`.

## Architecture

```
public/        web app (HTML, CSS, vanilla JS, no build step)
src/server.js  HTTP API: /api/scout (Server-Sent Events), /api/ask, /api/config, /api/health
src/agent.js   the scout agent loop and its tools        src/ask.js   follow-up agent
src/tools/     fetchPage (SSRF-safe), extract, deadline, eligibility   ← core logic, no AI
src/llm.js     any OpenAI-compatible model               src/tracing.js   Sentry gen_ai spans
bench/         baseline vs optimized benchmark           scripts/e2e.js   live end-to-end check
```

Safety: the agent can only open the link you gave and links found on pages it has read, private-network addresses are blocked with the resolved IP pinned, redirects are re-checked, pages are capped in size and time, requests are rate limited per IP, the page runs under a strict Content Security Policy, and all model output is escaped before it is shown.

## Built during the event

All code, design and assets in this repository were written between Dec 22 and Dec 27, 2026, inside the challenge window (Dec 9 to Dec 27). It uses open-source libraries listed in `package.json` (Express, the OpenAI SDK, Sentry's Node SDK, chrono-node, Luxon, htmlparser2).

## Deploy

`render.yaml` is a ready Render blueprint; a `Dockerfile` is included for anywhere else. Start with `node --import ./src/instrument.js src/server.js` so Sentry loads first. Settings are in `.env.example`.

## Limits and next steps

Cutoff reads public pages. Pages behind a login, or that draw everything with JavaScript after load, come back thin. It can be wrong, so it always quotes the page and shows what it assumed. Next: a browser extension that reads the page you're on, and a shared team queue.

## License

MIT
