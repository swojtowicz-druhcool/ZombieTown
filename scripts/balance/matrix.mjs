// Runs the balance sim over many skill/build/tuning combos in parallel.
//   node scripts/balance/matrix.mjs out.jsonl runs=15 skills=novice,average,skilled builds=all tune='{"spawn":0.6}' label=name
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { cpus } from 'node:os';

const [out = 'balance.jsonl', ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]));
const runs = Number(opt.runs ?? 10);
const skills = (opt.skills ?? 'novice,average,skilled').split(',');
const ALL = ['random', 'balanced', 'firepower', 'gunsmith', 'survival', 'mobility', 'gadgets', 'scavenger'];
const builds = !opt.builds || opt.builds === 'all' ? ALL : opt.builds.split(',');
const chunk = Number(opt.chunk ?? 5);
const seed0 = Number(opt.seed ?? 1000);

const jobs = [];
for (const skill of skills)
  for (const build of builds)
    for (let r = 0; r < runs; r += chunk) {
      const a = ['dist/balance-sim.mjs', '--runs', String(Math.min(chunk, runs - r)), '--skill', skill, '--build', build, '--seed', String(seed0 + r)];
      if (opt.tune) a.push('--tune', opt.tune);
      if (opt.label) a.push('--label', opt.label);
      jobs.push(a);
    }

const file = createWriteStream(out, { flags: 'a' });
let next = 0;
let done = 0;
const t0 = Date.now();
await new Promise((resolve) => {
  const workers = Math.max(1, cpus().length);
  let live = 0;
  const pump = () => {
    while (live < workers && next < jobs.length) {
      const p = spawn('node', jobs[next++], { stdio: ['ignore', 'pipe', 'ignore'] });
      live++;
      p.stdout.on('data', (d) => file.write(d));
      p.on('close', () => {
        live--;
        done++;
        process.stderr.write(`\r${done}/${jobs.length} jobs  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
        if (done === jobs.length) resolve();
        else pump();
      });
    }
  };
  pump();
});
file.end();
process.stderr.write('\n');
