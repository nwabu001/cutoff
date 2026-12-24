import http from 'node:http';
import { FIXTURES } from './fixtures.js';

/** Serve the fixture pages on 127.0.0.1. Resolves to { base, close }. */
export function startFixtureServer() {
  return new Promise((resolve) => {
    let base = '';
    const server = http.createServer((req, res) => {
      const path = new URL(req.url, 'http://x').pathname;
      for (const f of FIXTURES) {
        const page = path === f.path ? f.html : f.extra?.[path];
        if (page) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(page(base));
          return;
        }
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve({ base, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
