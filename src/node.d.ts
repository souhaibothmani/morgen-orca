// The few Node built-ins src/notify.ts uses (the worker runs in Orca's Node plugin host). Types
// only, so the repo needs no @types/node.
interface Buffer extends Uint8Array {
  toString(encoding?: 'utf8'): string
}
declare const Buffer: {
  from(data: Uint8Array): Buffer
}

declare const process: { platform: string }

declare module 'node:fs' {
  export const constants: { X_OK: number }
  export const promises: { access(path: string, mode: number): Promise<void> }
}

declare module 'node:url' {
  export function fileURLToPath(url: URL | string): string
}

declare module 'node:child_process' {
  export function execFile(file: string, args: string[], options: { timeout?: number }, done: (error: Error | null, stdout: string, stderr: string) => void): unknown
  export function spawn(
    file: string,
    args: string[],
    options: { stdio: ['ignore', 'pipe', 'ignore'] }
  ): {
    stdout: { on(event: 'data', listener: (chunk: Uint8Array) => void): void } | null
    on(event: 'error', listener: (error: Error) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
    kill(): void
  }
}
