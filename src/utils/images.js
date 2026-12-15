// Picks the picture for a cottage type on the server, so the browser loads the
// right file at once: a photo (kubo-pares.jpg) if one was added, otherwise the
// drawing (kubo-pares.svg), otherwise the default drawing for huts or rooms.
// (Trying files one by one in the browser behaved differently in Firefox.)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'img', 'cottages');
const cache = new Map();

export function slug(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function cottageImageUrl(category, type = 'cottage') {
  const key = `${category}|${type}`;
  if (cache.has(key)) return cache.get(key);
  const name = slug(category);
  const candidates = [`${name}.jpg`, `${name}.jpeg`, `${name}.png`, `${name}.webp`, `${name}.svg`, `default-${type}.svg`];
  const found = candidates.find((file) => fs.existsSync(path.join(DIR, file))) || 'default-cottage.svg';
  const url = `/img/cottages/${found}`;
  cache.set(key, url);
  return url;
}
