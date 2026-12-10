// Starts the web server. On first start it loads sample data, because the
// free Render plan has no permanent disk and the SQLite file resets.
import { createApp } from './app.js';
import { getDb } from './db/index.js';
import { seedIfEmpty } from './db/seed.js';

const PORT = Number(process.env.PORT) || 3000;

async function start() {
  getDb();
  const seeded = await seedIfEmpty(); // async: password hashing runs off the main thread's critical path
  if (seeded) console.log(`Sample data loaded: ${JSON.stringify(seeded)}`);
  createApp().listen(PORT, () => {
    console.log(`KuboStay running at http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Could not start KuboStay:', err);
  process.exit(1);
});
