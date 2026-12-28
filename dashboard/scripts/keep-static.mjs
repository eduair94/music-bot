/**
 * Keeps the CSS and JS files of recent builds next to the current ones.
 *
 * Their names carry a hash, so every deploy replaces them, and a page opened
 * (or cached by a CDN or a search engine) before the deploy asked for files
 * that were gone: it showed without styles. Runs before `next start`, which
 * lists `.next/static` once. The folder it keeps them in is a volume
 * (docker-compose.yml); without one there is nothing to do.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const KEEP_DAYS = 7;
const DAY_MS = 86_400_000;
/** In the volume: the files of the build that ran last. */
const LAST_BUILD = 'last-build.json';

/** Paths of the files under `dir`, relative to it. */
function filesIn(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));
}

function readList(file) {
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** Copies in two steps: a copy cut short never passes for the file. */
function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, `${to}.partial`);
  fs.renameSync(`${to}.partial`, to);
}

/**
 * @param {{ staticDir: string, keepDir: string, buildList: string, now?: number }} options
 *   `buildList`: where the build's own file list is kept, beside the build. After
 *   a restart `staticDir` holds the restored files too.
 * @returns {{ current: number, restored: number, dropped: number } | null} null: no folder to keep them in.
 */
export function keepStatic({ staticDir, keepDir, buildList, now = Date.now() }) {
  if (!fs.existsSync(keepDir)) return null;
  let current = readList(buildList);
  if (!current) {
    current = filesIn(staticDir);
    fs.writeFileSync(buildList, JSON.stringify(current));
  }

  const keepFiles = path.join(keepDir, 'files');
  const lastBuild = path.join(keepDir, LAST_BUILD);
  for (const file of current) {
    const kept = path.join(keepFiles, file);
    if (!fs.existsSync(kept)) copy(path.join(staticDir, file), kept);
  }
  // A file's date is the last time a running build had it. The previous build had its files until now.
  const seen = new Date(now);
  for (const file of new Set([...(readList(lastBuild) ?? []), ...current])) {
    const kept = path.join(keepFiles, file);
    if (fs.existsSync(kept)) fs.utimesSync(kept, seen, seen);
  }
  fs.writeFileSync(lastBuild, JSON.stringify(current));

  const result = { current: current.length, restored: 0, dropped: 0 };
  for (const file of filesIn(keepFiles)) {
    const kept = path.join(keepFiles, file);
    const served = path.join(staticDir, file);
    if (file.endsWith('.partial') || now - fs.statSync(kept).mtimeMs > KEEP_DAYS * DAY_MS) {
      fs.rmSync(kept);
      result.dropped++;
    } else if (!fs.existsSync(served)) {
      copy(kept, served);
      result.restored++;
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = keepStatic({ staticDir: '.next/static', keepDir: 'static-keep', buildList: '.next/static-build.json' });
    console.log(result ? `[keep-static] ${result.current} files in this build, ${result.restored} of earlier ones restored, ${result.dropped} dropped` : '[keep-static] no static-keep folder, nothing kept');
  } catch (error) {
    // The site works without the old files.
    console.error('[keep-static] failed, starting with this build only:', error);
  }
}
