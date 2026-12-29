import path from 'node:path';
import { readdir, stat } from 'node:fs/promises';

/**
 * The firmware files that ship with the app (resources/firmware).
 * @param {string} directory
 * @returns {Promise<{name: string, path: string, date: string}[]>} by name, empty without the directory
 */
export async function listBundledFirmware(directory) {
  const names = await readdir(directory).catch(() => []);
  return Promise.all(names.filter(name => name.endsWith('.hex')).sort().map(async name => {
    const file = path.join(directory, name);
    return { name, path: file, date: (await stat(file)).mtime.toISOString() };
  }));
}
