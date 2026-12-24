'use strict';

// Local development server: serves the static page and the same handler Vercel runs,
// with no dependencies so `node server.js` is the whole setup.
const http = require('http');
const fs = require('fs');
const path = require('path');
const handler = require('./api/chat');

const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  if (req.url.split('?')[0] === '/api/chat') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = raw ? JSON.parse(raw) : {};
      } catch {
        parsed = {};
      }
      const shim = {
        status(code) {
          res.statusCode = code;
          return shim;
        },
        json(obj) {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(obj));
        }
      };
      handler({ method: req.method, headers: req.headers, body: parsed }, shim);
    });
    return;
  }
  const urlPath = req.url.split('?')[0];
  const file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.statusCode = 404;
    res.end('not found');
    return;
  }
  res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, () => console.log(`support agent on http://localhost:${PORT}`));
