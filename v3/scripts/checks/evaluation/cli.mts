import { main } from './run.mts';
import { runSelftest } from './selftest.mts';

if (process.argv.slice(2).includes('--selftest')) {
  process.exitCode = (await runSelftest()) ? 3 : 0;
} else await main();
