import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Small JSON file for recent history. Losing it only blanks the charts, so a
 * missing or damaged file is never fatal.
 */
export class Store {
  constructor(file) {
    this.file = file;
    this.data = { status: {}, series: {} };
    this.writing = Promise.resolve();
  }

  async load() {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      this.data = { status: data.status ?? {}, series: data.series ?? {} };
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`history: starting empty (${err.message})`);
    }
    return this;
  }

  save() {
    this.writing = this.writing.then(async () => {
      try {
        await mkdir(dirname(this.file), { recursive: true });
        await writeFile(`${this.file}.tmp`, JSON.stringify(this.data));
        await rename(`${this.file}.tmp`, this.file);
      } catch (err) {
        console.warn(`history: not saved (${err.message})`);
      }
    });
    return this.writing;
  }

  /** Adds a point to a named series, at most one per `every` ms, and drops old points. */
  record(name, value, { now = Date.now(), every = 3600e3, keep = 7 * 86400e3 + 3600e3 } = {}) {
    const points = (this.data.series[name] ??= []);
    const last = points.at(-1);
    if (!last || now - last[0] >= every) points.push([now, value]);
    while (points.length && now - points[0][0] > keep) points.shift();
    return points;
  }

  series(name) {
    return this.data.series[name] ?? [];
  }
}
