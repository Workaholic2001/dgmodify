const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT_DIR = path.resolve(__dirname);
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const BLOCKED_FILES = new Set([
  'server.js',
  'package.json',
  'package-lock.json',
  'metadata.json',
  'admin.html',
  'firebase-applet-config.json',
  'firebase-blueprint.json',
  'firestore.rules',
  'firestore.rules.test.ts',
  'security_spec.md',
  'eslint.config.mjs',
  'tsconfig.json'
]);
const ADMIN_ROUTE = '/dg-studio-portal';
const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.js': 'application/javascript; charset=UTF-8',
  '.map': 'application/json',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

function resolveSafeFile(baseDir, relativePath, checkBlocked) {
  const filePath = path.resolve(baseDir, relativePath);
  const rel = path.relative(baseDir, filePath).replace(/\\/g, '/');
  if (
    !filePath.startsWith(baseDir + path.sep) ||
    path.basename(filePath).startsWith('.') ||
    (checkBlocked && (BLOCKED_FILES.has(rel) || rel.startsWith('src/') || rel.startsWith('node_modules/')))
  ) {
    return null;
  }
  return filePath;
}

function serveFile(res, filePath, extraHeaders = {}) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isImage = ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.svg' || ext === '.gif';
  const defaultHeaders = isImage ? { 'Cache-Control': 'public, max-age=86400' } : {};

  res.writeHead(200, { 'Content-Type': contentType, ...defaultHeaders, ...extraHeaders });
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
    }
    res.end('500 Internal Server Error');
  });
  stream.pipe(res);
}

const server = http.createServer((req, res) => {
  let reqPath;
  try {
    reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('400 Bad Request');
    return;
  }

  if (reqPath === ADMIN_ROUTE || reqPath === `${ADMIN_ROUTE}/`) {
    const adminFile = path.join(ROOT_DIR, 'admin.html');
    serveFile(res, adminFile, {
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'Cache-Control': 'no-store'
    });
    return;
  }

  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  const relativePath = reqPath.replace(/^\/+/, '');
  const rootCandidate = resolveSafeFile(ROOT_DIR, relativePath, true);
  const publicCandidate = resolveSafeFile(PUBLIC_DIR, relativePath, false);

  if (!rootCandidate && !publicCandidate) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('404 Not Found');
    return;
  }

  const tryPublic = () => {
    if (!publicCandidate) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
      return;
    }
    fs.stat(publicCandidate, (pubErr, pubStats) => {
      if (pubErr || !pubStats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404 Not Found');
        return;
      }
      serveFile(res, publicCandidate);
    });
  };

  if (!rootCandidate) {
    tryPublic();
    return;
  }

  fs.stat(rootCandidate, (err, stats) => {
    if (err || !stats.isFile()) {
      tryPublic();
      return;
    }
    serveFile(res, rootCandidate);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}/`);
});
