import { spawn } from 'node:child_process';
import { once } from 'node:events';

const commands = [
  ['tsx', 'watch', 'server/main.ts'],
  ['vite', ...process.argv.slice(2)],
];
const children = commands.map(([command, ...args]) => spawn(command, args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, HOST: process.env.HOST || '127.0.0.1' },
}));
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill();
}
process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));
await Promise.all(children.map(async child => {
  try {
    const [code] = await once(child, 'close');
    stop(code ?? 1);
  } catch (error) {
    console.error(error);
    stop(1);
  }
}));
