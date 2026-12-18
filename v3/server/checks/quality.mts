import { readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { inspectNovel, inspectShots, work, message, project } from '../src/services/quality/offline';

const root = resolve(process.env.DATA_DIR ?? '../data', 'works');
const totals = new Map<string, number>();
function add(key: string, value = 1) {
  totals.set(key, (totals.get(key) ?? 0) + value);
}

for (const entry of await readdir(root, {withFileTypes:true})) {
  if (!entry.isDirectory()) continue;
  const dir = join(root, entry.name);
  try {
    const w = work.parse(JSON.parse(await readFile(join(dir,'work.json'), 'utf8')));
    if (w.mode === 'novel') {
      const text = await readFile(join(dir, 'messages.jsonl'), 'utf8').catch((err:NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return '';
        throw err;
      });
      const rows = text.split(/\r?\n/).filter(line => line.trim()).map(line => message.parse(JSON.parse(line)));
      const stats = inspectNovel(rows, w.settings);
      add('novels');
      if (stats.chapters) add('withChapters');
      for (const [key,value] of Object.entries(stats)) add(key, value);
    } else if (w.mode === 'duanju') {
      const p = project.parse(JSON.parse(await readFile(join(dir,'duanju','project.json'), 'utf8')));
      add('projects');
      for (const [key,value] of Object.entries(inspectShots(p))) add(key, value);
    }
  } catch (err) {
    console.error('读取失败', entry.name, err instanceof Error ? err.name : '未知错误');
    process.exitCode = 1;
  }
}
for (const [key,value] of totals) console.log(key, value);
