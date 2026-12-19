/// <reference types="vitest/config" />
import { appendFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Dev only: the app POSTs its "[voiceOS]" log lines to /__log, and they are appended
 * to dev.log in the project root. This makes a test in any browser readable afterwards.
 */
function devLog(): Plugin {
  return {
    name: 'voiceos-dev-log',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__log', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.on('data', (chunk: Buffer) => {
          body += chunk.toString();
        });
        req.on('end', () => {
          appendFileSync('dev.log', `${new Date().toISOString()} ${body.slice(0, 2000)}\n`);
          res.statusCode = 204;
          res.end();
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), devLog()],
  server: { port: 5173 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
