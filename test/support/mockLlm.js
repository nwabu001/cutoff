// A scripted OpenAI-compatible server for tests. It plays a reasonable model:
// fetch the page, call the tools, then submit a report. Options let a test
// inject the broken tool calls that open-weight models sometimes send.
import http from 'node:http';

export function startMockLlm({ brokenArgsOnce = false, plainTextOnce = false, delayMs = 0, failStatus = 0, rejectToolCalls = 0, nullHint = false, fetchFirst = [], skipFetch = false, refetch = false, askUrl = '' } = {}) {
  let broken = brokenArgsOnce;
  let plain = plainTextOnce;
  let rejects = rejectToolCalls;
  const requests = [];
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', async () => {
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        if (failStatus) {
          res.writeHead(failStatus, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'mock provider failure', type: 'server_error' } }));
          return;
        }
        const json = JSON.parse(body || '{}');
        requests.push(json);
        if (rejects > 0) {
          // What Groq sends when a tool call does not match its schema.
          rejects--;
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Tool call validation failed: parameters for tool resolve_deadline did not match schema', type: 'invalid_request_error', code: 'tool_use_failed' } }));
          return;
        }
        const reply = respond(json);
        const out = {
          id: `chatcmpl-${requests.length}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: json.model,
          choices: [{ index: 0, finish_reason: reply.tool_calls ? 'tool_calls' : 'stop', message: { role: 'assistant', content: reply.content ?? null, ...(reply.tool_calls ? { tool_calls: reply.tool_calls } : {}) } }],
          usage: { prompt_tokens: Math.ceil(JSON.stringify(json.messages).length / 4), completion_tokens: 60, total_tokens: Math.ceil(JSON.stringify(json.messages).length / 4) + 60 },
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      });
    });

    let n = 0;
    const call = (name, args, raw) => ({ id: `call_${++n}`, type: 'function', function: { name, arguments: raw ?? JSON.stringify(args) } });

    function respond({ messages, tools }) {
      const toolNames = (tools || []).map((t) => t.function.name);
      const optimized = toolNames.includes('resolve_deadline');
      const followup = toolNames.includes('search_page');
      const user = messages.find((m) => m.role === 'user')?.content || '';
      const url = (user.match(/Hackathon page: (\S+)/) || [])[1];
      const toolMsgs = messages.filter((m) => m.role === 'tool');
      const usedTools = messages.filter((m) => m.tool_calls).flatMap((m) => m.tool_calls.map((c) => c.function.name));

      if (followup) {
        if (!toolMsgs.length && tools) return { tool_calls: [call('search_page', { url: askUrl || (messages[0].content.match(/"url":"([^"]+)"/) || [])[1], query: 'team size members' })] };
        return { content: 'Yes. The rules say "You may enter solo or in a team of up to four."' };
      }
      if (plain) {
        plain = false;
        return { content: 'The deadline is December 27.' };
      }
      // A model that keeps asking for the same page for as long as it is allowed to.
      if (refetch && toolNames.includes('fetch_page')) return { tool_calls: [call('fetch_page', { url })] };
      // A model that tries other addresses first, or answers without reading.
      if (skipFetch && !toolMsgs.length) return { tool_calls: [call('submit_report', { name: 'Guess', deadline_text: 'December 27, 2026 at 11:59 PM PST', eligibility_facts: {}, submission_checklist: ['A guess'], confidence: 'high' })] };
      if (toolMsgs.length < fetchFirst.length) return { tool_calls: [call('fetch_page', { url: fetchFirst[toolMsgs.length] })] };
      if (fetchFirst.length && toolMsgs.length === fetchFirst.length) return { tool_calls: [call('fetch_page', { url })] };
      if (!usedTools.includes('fetch_page')) {
        if (broken) {
          broken = false;
          return { tool_calls: [call('fetch_page', null, '```json\n{"url": "' + url + '",}\n```')] };
        }
        return { tool_calls: [call('fetch_page', { url })] };
      }
      const lastTool = toolMsgs[toolMsgs.length - 1]?.content || '';
      if (lastTool.includes('"error":"invalid_arguments"')) return { tool_calls: [call('fetch_page', { url })] };
      const facts = { min_age: 18, allowed_countries: ['worldwide'], format: 'online', solo_allowed: true };
      const base = {
        name: 'Lighthouse Agents Challenge',
        organizer: 'Example platform',
        prize_summary: '3 x $1,000',
        deadline_text: 'December 27, 2026 at 11:59 PM PST',
        eligibility_facts: facts,
        submission_checklist: ['Publish a write-up post', 'Include a demo'],
        judging_criteria: ['Usefulness'],
        sources: [{ claim: 'deadline', quote: 'Entries close December 27, 2026 at 11:59 PM PST.' }],
        confidence: 'high',
      };
      if (!optimized) {
        return { tool_calls: [call('submit_report', { ...base, deadline_utc: '2026-12-27T23:59:00Z', eligibility_verdict: 'eligible', eligibility_reasons: ['Open worldwide'] })] };
      }
      if (!usedTools.includes('resolve_deadline')) {
        return { tool_calls: [call('resolve_deadline', { deadline_text: base.deadline_text, ...(nullHint ? { timezone_hint: null } : {}) }), call('check_eligibility', { facts })] };
      }
      return { tool_calls: [call('submit_report', base)] };
    }

    server.listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}/v1`;
      resolve({ base, requests, fetchFirst, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
