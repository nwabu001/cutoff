// Collects Sentry envelopes so tests can check the spans the app sends.
import http from 'node:http';
import zlib from 'node:zlib';

export function startMockSentry() {
  const envelopes = [];
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        let buf = Buffer.concat(chunks);
        if (req.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf);
        envelopes.push(buf.toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ dsn: `http://publickey@127.0.0.1:${port}/1`, envelopes, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

/** Pull every span-like object (transactions and their child spans) out of envelopes. */
export function spansFrom(envelopes) {
  const spans = [];
  for (const env of envelopes) {
    for (const line of env.split('\n')) {
      let item;
      try {
        item = JSON.parse(line);
      } catch {
        continue;
      }
      if (item.type === 'transaction') {
        spans.push({ op: item.contexts?.trace?.op, description: item.transaction, data: item.contexts?.trace?.data || {} });
        for (const s of item.spans || []) spans.push({ op: s.op, description: s.description, data: s.data || {} });
      }
      if (Array.isArray(item.items)) for (const s of item.items) spans.push({ op: s.attributes?.['sentry.op']?.value || s.op, description: s.name, data: Object.fromEntries(Object.entries(s.attributes || {}).map(([k, v]) => [k, v?.value ?? v])) });
    }
  }
  return spans;
}
