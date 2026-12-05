import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const html = readFileSync('index.html', 'utf8');
const scriptTag = /<script\\b([^>]*)>([\\s\\S]*?)<\\/script\\s*>/gi;
let match, checked = 0, failures = [];
while ((match = scriptTag.exec(html))) {
  const attrs = match[1] || '';
  if (/\\bsrc\\s*=/.test(attrs)) continue;
  const type = (attrs.match(/\\btype\\s*=\\s*["']?([^"'\\s>]+)/i) || [,''])[1].toLowerCase();
  if (type && !['text/javascript','application/javascript','module'].includes(type)) continue;
  const source = match[2];
  if (!source.trim()) continue;
  const file = `.teacher-inline-${checked}.js`;
  writeFileSync(file, source);
  const result = spawnSync('node', ['--check', file], { encoding: 'utf8' });
  unlinkSync(file);
  checked++;
  if (result.status !== 0) failures.push({ file, stderr: result.stderr || result.stdout });
}
if (failures.length) {
  for (const failure of failures) {
    console.error(`Syntax error in ${failure.file}\\n${failure.stderr}`);
  }
  process.exit(1);
}
console.log(`JavaScript syntax OK: ${checked} inline script block(s) checked.`);
