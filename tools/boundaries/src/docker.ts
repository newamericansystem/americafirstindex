import { spawn } from 'node:child_process';
import type { Log } from './context.ts';

/** felt/tippecanoe publishes no image, so it is built from the release tag's Dockerfile and cached locally. */
export const TIPPECANOE_VERSION = '2.79.0';
export const TIPPECANOE_IMAGE = `afi-tippecanoe:${TIPPECANOE_VERSION}`;
export const PMTILES_IMAGE = 'protomaps/go-pmtiles:v1.31.2';

export type RunResult = { code: number; output: string };

/** Runs a command, streaming output to the log; resolves with the exit code and combined output. */
export function run(cmd: string, args: string[], log: Log, { quiet = false } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const onData = (buf: Buffer) => {
      const text = buf.toString();
      output += text;
      if (output.length > 1_000_000) output = output.slice(-500_000);
      if (!quiet) for (const line of text.split(/\r?\n|\r/)) if (line.trim()) log(`    ${line.trimEnd()}`);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
  });
}

export async function ensureTippecanoeImage(log: Log) {
  const inspect = await run('docker', ['image', 'inspect', TIPPECANOE_IMAGE], log, { quiet: true });
  if (inspect.code === 0) return;
  log(`  building ${TIPPECANOE_IMAGE} from felt/tippecanoe ${TIPPECANOE_VERSION} (one time, a few minutes)`);
  const build = await run(
    'docker',
    ['build', '-q', '-t', TIPPECANOE_IMAGE, `https://github.com/felt/tippecanoe.git#${TIPPECANOE_VERSION}`],
    log,
  );
  if (build.code !== 0) throw new Error(`docker build of ${TIPPECANOE_IMAGE} failed`);
}

/** `docker run` with `dir` mounted at /data as the working directory, running as the current user. */
export function dockerRun(image: string, dir: string, args: string[], log: Log, opts: { quiet?: boolean } = {}) {
  const user = typeof process.getuid === 'function' ? ['--user', `${process.getuid()}:${process.getgid!()}`] : [];
  return run('docker', ['run', '--rm', ...user, '-v', `${dir}:/data`, '-w', '/data', image, ...args], log, opts);
}
