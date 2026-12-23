import 'dotenv/config';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { downloadDataset, loadDataset } from './dataset.js';

const path = process.env.TWIGGY_DATASET_ZIP;
if (!path) throw new Error('Set TWIGGY_DATASET_ZIP to the build location for the dataset archive.');

const exists = await stat(path).then(() => true, (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return false;
  throw error;
});
if (!exists) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, await downloadDataset(), { flag: 'wx' });
}
await loadDataset(path);
console.log('Official Twiggy dataset is ready for seeding.');
