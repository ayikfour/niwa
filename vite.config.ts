import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** The sound desk (development only): its page at /tool/sound, and POST /tool/sound/save, which writes { tuning, notes } into the project. */
const soundDesk = (): Plugin => ({
  name: 'sound-desk', apply: 'serve',
  configureServer(server) {
    // (a tuned song is baked again a little after the last touch of it: what the game plays is the desk's)
    let wait: ReturnType<typeof setTimeout> | undefined, baking: ChildProcess | null = null;
    const bakeSoon = () => { clearTimeout(wait); wait = setTimeout(() => { if (baking) return bakeSoon(); baking = spawn('npm', ['run', '-s', 'bake'], { cwd: server.config.root, stdio: 'inherit' }); baking.on('exit', () => { baking = null; }); }, 15000); };
    const tuning = resolve(server.config.root, 'src/sound/tuning.json'), notes = resolve(server.config.root, 'work/sound-notes.json');
    server.middlewares.use((req, _res, next) => { if (/^\/tool\/sound\/?([?#]|$)/.test(req.url ?? '')) req.url = '/tool/sound/index.html'; next(); });
    server.middlewares.use('/tool/sound/save', (req, res) => {
      // (only this page may write, and only these two files)
      const from = req.headers.origin ?? '';
      if (req.method !== 'POST' || !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(from) || new URL(from).host !== req.headers.host) { res.statusCode = 403; res.end(); return; }
      let body = '';
      req.on('data', (d: Buffer) => { body += d; if (body.length > 2e6) req.destroy(); });
      req.on('end', () => {
        try {
          const d = JSON.parse(body) as { tuning: object; notes: object };
          if (typeof d.tuning !== 'object' || typeof d.notes !== 'object') throw new Error('not a tuning');
          mkdirSync(resolve(server.config.root, 'work'), { recursive: true });
          writeFileSync(tuning, JSON.stringify(d.tuning, null, 2) + '\n'); writeFileSync(notes, JSON.stringify(d.notes, null, 2) + '\n');
          for (const m of server.moduleGraph.getModulesByFile(tuning) ?? []) server.moduleGraph.invalidateModule(m);
          res.end('ok'); bakeSoon();
        } catch (e) { res.statusCode = 400; res.end(String(e)); }
      });
    });
  },
});
export default defineConfig({
  plugins: [soundDesk()],
  // (the desk writes these itself: the page it's open in shouldn't reload for it)
  server: { port: 5179, strictPort: true, watch: { ignored: ['**/src/sound/tuning.json', '**/work/sound-notes.json', '**/src/sound/baked/**'] } },
  // (the sound desk, tool/sound, is for development: it isn't built)
  build: { rollupOptions: { input: { main: 'index.html', freeform: 'freeform.html', stamps: 'stamps.html' } } },
});
