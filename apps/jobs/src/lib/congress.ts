import { CongressClient, type Logger } from '@afi/congress';

let client: CongressClient | undefined;

export function getCongressClient(): CongressClient {
  if (!client) {
    const apiKey = process.env.CONGRESS_API_KEY;
    // An unresolved Key Vault reference arrives as the literal "@Microsoft.KeyVault(...)" string.
    if (!apiKey || apiKey.startsWith('@Microsoft.KeyVault')) throw new Error('CONGRESS_API_KEY is not set');
    client = new CongressClient({ apiKey });
  }
  return client;
}

/** A secret app setting, or null when unset or an unresolved Key Vault reference ("@Microsoft.KeyVault(...)"). */
export function secret(name: string): string | null {
  const v = process.env[name]?.trim();
  return v && !v.startsWith('@Microsoft.KeyVault') ? v : null;
}

export function intSetting(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

type LogSink = {
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
};

/** Adapts an InvocationContext (or console) to the sync Logger. */
export function toLogger(sink: LogSink): Logger {
  const fmt = (message: string, extra?: Record<string, unknown>) =>
    extra ? `${message} ${JSON.stringify(extra)}` : message;
  return {
    info: (m, e) => sink.log(fmt(m, e)),
    warn: (m, e) => sink.warn(fmt(m, e)),
    error: (m, e) => sink.error(fmt(m, e)),
  };
}
