/**
 * 감사 전 자동 검증(Goal.verifyCmd) 실행. 셸을 거쳐 그룹 작업 폴더에서 돌리고, 출력은 마지막 4000자만 남긴다.
 * 시간 초과는 프로세스 트리를 죽이고 실패(timedOut)로 돌려준다 — 감사 세션을 띄우지 않고 재시도로 보낸다.
 */
import { execFileSync, spawn } from 'node:child_process';
import type { VerifyResult } from './audit-run.ts';

const OUTPUT_TAIL_LIMIT = 4_000;

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(pid, 'SIGKILL');
  } catch {
    // 이미 끝난 프로세스다.
  }
}

export function runVerify(cwd: string, cmd: string, timeoutMs = 600_000): Promise<VerifyResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, { cwd, shell: true, windowsHide: true });
    let output = '';
    let timedOut = false;
    let settled = false;

    const append = (chunk: Buffer): void => {
      output += chunk.toString();
      if (output.length > OUTPUT_TAIL_LIMIT) output = output.slice(-OUTPUT_TAIL_LIMIT);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);

    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode, outputTail: output, timedOut });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);

    child.on('error', (error) => {
      append(Buffer.from(String(error)));
      finish(null);
    });
    child.on('close', (code) => finish(code));
  });
}
