import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider';

/**
 * Record and replay model calls, so agent tests and evals run the same way every time without a
 * model. Wraps a model: `record` calls it and saves each answer to `file`; `replay` answers from
 * `file` and never calls it, failing on a prompt it has no recording for. A recording is keyed by
 * the prompt, tools and settings, and holds only what the model returned, never a token or header.
 */
export type CassetteMode = 'record' | 'replay';

type Entry =
  | { kind: 'generate'; result: LanguageModelV4GenerateResult }
  | { kind: 'stream'; parts: LanguageModelV4StreamPart[] };
type Cassette = Record<string, Entry>;

export class CassetteMissError extends Error {
  constructor(file: string) {
    super(
      `No recorded model answer for this prompt in ${file}. Record it with the model connected ` +
        '(`pnpm evals:record`), or update the recording after changing the prompt.',
    );
    this.name = 'CassetteMissError';
  }
}

/**
 * The part of a call that decides the answer. Signals and headers do not, and neither does the
 * `createdAt` time Mastra stamps on each message.
 */
function keyOf(kind: Entry['kind'], options: LanguageModelV4CallOptions): string {
  const rest = { ...options, abortSignal: undefined, headers: undefined };
  return createHash('sha256')
    .update(JSON.stringify([kind, rest], (k, v: unknown) => (k === 'createdAt' ? undefined : v)))
    .digest('hex')
    .slice(0, 32);
}

/** JSON turns dates into strings; the model contract wants them back as dates. */
function revive<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (key, v: unknown) =>
    key === 'timestamp' && typeof v === 'string' ? new Date(v) : v,
  ) as T;
}

function load(file: string): Cassette {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Cassette) : {};
}

function save(file: string, key: string, entry: Entry): void {
  const cassette = load(file);
  cassette[key] = entry;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(cassette, null, 2)}\n`);
}

export function withCassette(
  inner: LanguageModelV4,
  { file, mode }: { file: string; mode: CassetteMode },
): LanguageModelV4 {
  const recorded = (kind: Entry['kind'], options: LanguageModelV4CallOptions) => {
    const entry = load(file)[keyOf(kind, options)];
    if (entry?.kind !== kind) throw new CassetteMissError(file);
    return revive(entry);
  };

  return {
    specificationVersion: 'v4',
    provider: inner.provider,
    modelId: inner.modelId,
    supportedUrls: inner.supportedUrls,

    async doGenerate(options) {
      if (mode === 'replay') {
        const entry = recorded('generate', options);
        if (entry.kind === 'generate') return entry.result;
      }
      const result = await inner.doGenerate(options);
      save(file, keyOf('generate', options), {
        kind: 'generate',
        result: { ...result, request: {}, response: { ...result.response, headers: {} } },
      });
      return result;
    },

    async doStream(options) {
      if (mode === 'replay') {
        const entry = recorded('stream', options);
        const parts = entry.kind === 'stream' ? entry.parts : [];
        return {
          stream: new ReadableStream<LanguageModelV4StreamPart>({
            start(controller) {
              for (const part of parts) controller.enqueue(part);
              controller.close();
            },
          }),
        };
      }
      const { stream, ...rest } = await inner.doStream(options);
      const parts: LanguageModelV4StreamPart[] = [];
      const key = keyOf('stream', options);
      const tee = stream.pipeThrough(
        new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform(part, controller) {
            parts.push(part);
            controller.enqueue(part);
          },
          flush() {
            save(file, key, { kind: 'stream', parts });
          },
        }),
      );
      return { ...rest, stream: tee };
    },
  };
}
