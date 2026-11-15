import { defineConfig } from 'vite';

// GitHub Pages serves this project from /cosmos-sandbox/, so production builds use that base path.
// `npm run dev` still runs at the root (http://localhost:5173).
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/cosmos-sandbox/' : '/'
}));
