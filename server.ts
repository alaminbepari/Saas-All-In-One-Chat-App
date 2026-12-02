import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { initDatabase } from './server/db';
import { authRouter } from './server/routes/authRoutes';
import { workspaceRouter } from './server/routes/workspaceRoutes';
import { adminRouter } from './server/routes/adminRoutes';
import { verifySameOriginMutation } from './server/security';

initDatabase();

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  const port = Number(process.env.PORT || 3000);

  // Capture raw body for cryptographic Stripe webhook verification
  app.use(
    express.json({
      limit: '24mb',
      verify: (req, _res, buf) => {
        if (req.url?.includes('/api/payments/webhook/stripe')) {
          (req as unknown as { rawBody?: Buffer }).rawBody = buf;
        }
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // Basic security headers (avoid X-Frame-Options so AI Studio preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // API routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'zelora-ai' });
  });

  app.use('/api/auth', verifySameOriginMutation, authRouter);
  app.use(
    '/api',
    (req, res, next) => {
      if (req.path.startsWith('/payments/webhook/')) {
        next();
        return;
      }
      verifySameOriginMutation(req, res, next);
    },
    workspaceRouter
  );
  app.use('/api/admin', verifySameOriginMutation, adminRouter);

  // Unknown API route returns JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (isProd && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    // Prevent Vite 8 middlewareMode from opening unproxied HMR WebSockets on port 24678
    if (process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    if (process.env.DISABLE_HMR === 'true') {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(`
export class ErrorOverlay extends HTMLElement {}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url) {
  return url;
}
`);
      });
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Zelora AI server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Zelora AI server:', err);
  process.exit(1);
});
