// A scripted OpenAI-compatible server for tests. It plays a reasonable model:
// fetch the page, call the tools, then submit a report. Options let a test
// inject the broken tool calls that open-weight models sometimes send.
import http from 'node:http';

export function startMockLlm({ brokenArgsOnce = false, plainTextOnce = false, delayMs = 0, failStatus = 0, rejectToolCalls = 0, nullHint = false, fetchFirst = [], skipFetch = false, refetch = false, script = null, askUrl = '' } = {}) {
  let broken = brokenArgsOnce;
  let plain = plainTextOnce;
  // Exact replies to give, in order; the last one repeats. Used to replay a real trace.
  const lines = script ? [...script] : null;
  const scriptReports = script?.some((l) => l[0] === 'submit_report');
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
        const name = reply.tool_calls?.[0].function.name;
        const chosen = json.tool_choice?.function?.name;
        // Groq refuses a call to a tool that is not offered, or is not the one asked for.
        const refusal = name && !json.tools?.some((t) => t.function.name === name) ? `'${name}' which was not in request.tools` : name && chosen && name !== chosen ? `'${name}' which does not match request.tool_choice: '${chosen}'` : '';
        if (refusal) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: `Tool call validation failed: attempted to call tool ${refusal}`, type: 'invalid_request_error', code: 'tool_use_failed' } }));
          return;
        }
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
      // In the report stage only submit_report is offered, and the instructions name no other tool.
      const reporting = /finished reading/.test(messages[0].content);
      const optimized = reporting || toolNames.includes('resolve_deadline');
      const followup = toolNames.includes('search_page');
      const user = messages.find((m) => m.role === 'user')?.content || '';
      const url = (user.match(/Hackathon page: (\S+)/) || [])[1];
      const toolMsgs = messages.filter((m) => m.role === 'tool');
      const usedTools = messages.filter((m) => m.tool_calls).flatMap((m) => m.tool_calls.map((c) => c.function.name));

      const facts = { min_age: 18, allowed_countries: ['worldwide'], format: 'online', solo_allowed: true };
      const reportArgs = {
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

      if (lines && !(reporting && !scriptReports)) {
        const line = lines.length > 1 ? lines.shift() : lines[0];
        return typeof line === 'string' ? { content: line } : { tool_calls: [call(line[0], line[1])] };
      }
      if (followup) {
        if (!toolMsgs.length && tools) return { tool_calls: [call('search_page', { url: askUrl || (messages[0].content.match(/"url":"([^"]+)"/) || [])[1], query: 'team size members' })] };
        return { content: 'Yes. The rules say "You may enter solo or in a team of up to four."' };
      }
      if (plain) {
        plain = false;
        return { content: 'The deadline is December 27.' };
      }
      // A model that keeps asking for the same page while its instructions mention it, offered or not.
      if (refetch && !reporting) return { tool_calls: [call('fetch_page', { url })] };
      if (reporting) return { tool_calls: [call('submit_report', reportArgs)] };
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
      if (!optimized) {
        return { tool_calls: [call('submit_report', { ...reportArgs, deadline_utc: '2026-12-27T23:59:00Z', eligibility_verdict: 'eligible', eligibility_reasons: ['Open worldwide'] })] };
      }
      if (!usedTools.includes('resolve_deadline')) {
        return { tool_calls: [call('resolve_deadline', { deadline_text: reportArgs.deadline_text, ...(nullHint ? { timezone_hint: null } : {}) }), call('check_eligibility', { facts })] };
      }
      return { tool_calls: [call('submit_report', reportArgs)] };
    }

    server.listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}/v1`;
      resolve({ base, requests, fetchFirst, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
