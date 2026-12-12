import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Our own dish photos (frontend/public/assets/food/dish/<dish-name>.webp), matched by name exactly as the apps do (foodpics.js).
const DISH_DIR = fileURLToPath(new URL('../../../frontend/public/assets/food/dish/', import.meta.url));
let dishSet = null;
export const dishPhotos = () => (dishSet ??= new Set((() => { try { return fs.readdirSync(DISH_DIR); } catch { return []; } })().filter((f) => f.endsWith('.webp')).map((f) => f.slice(0, -5))));
export const slugOf = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// true when the apps already show a photo for this dish name
export const hasDishPhoto = (name) => dishPhotos().has(slugOf(name));
