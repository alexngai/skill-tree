/**
 * AWS SageMaker {@link EmbeddingProvider}.
 *
 * Invokes a SageMaker real-time inference endpoint. Endpoint I/O contracts
 * vary by the deployed model, so request serialization and response parsing
 * are configurable; the defaults match HuggingFace TEI / feature-extraction
 * images (`{ inputs: string[] }` → `number[][]`).
 *
 * `@aws-sdk/client-sagemaker-runtime` is an OPTIONAL dependency, lazily
 * imported on first use. Wrap in a {@link CachingEmbeddingProvider} for reuse.
 *
 * @packageDocumentation
 */

import type { EmbeddingProvider } from '../types.js';

export interface SageMakerEmbeddingConfig {
  /** Name of the deployed SageMaker endpoint (required). */
  endpointName: string;
  /** AWS region. Falls back to AWS_REGION / AWS_DEFAULT_REGION. */
  region?: string;
  /** Request content type. Default: `application/json`. */
  contentType?: string;
  /**
   * Serialize the batch of texts into the endpoint's request body.
   * Default: `JSON.stringify({ inputs: texts })` (HF TEI style).
   */
  serialize?: (texts: string[]) => string;
  /**
   * Parse the endpoint's raw response string into vectors. Default handles
   * `number[][]`, `{ embeddings: number[][] }`, and `{ vectors: number[][] }`.
   */
  deserialize?: (raw: string) => number[][];
  /**
   * Low-level invoke seam: given (endpointName, body, contentType), return the
   * raw response string. Defaults to a lazily-imported SageMaker runtime client.
   * Override for testing or custom auth.
   */
  invoke?: (endpointName: string, body: string, contentType: string) => Promise<string>;
}

function defaultSerialize(texts: string[]): string {
  return JSON.stringify({ inputs: texts });
}

function defaultDeserialize(raw: string): number[][] {
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed) && Array.isArray(parsed[0])) return parsed as number[][];
  if (Array.isArray(parsed?.embeddings)) return parsed.embeddings;
  if (Array.isArray(parsed?.vectors)) return parsed.vectors;
  throw new Error(
    'Could not parse SageMaker embedding response; pass a custom `deserialize`.',
  );
}

export class SageMakerEmbeddingProvider implements EmbeddingProvider {
  private endpointName: string;
  private region?: string;
  private contentType: string;
  private serialize: (texts: string[]) => string;
  private deserialize: (raw: string) => number[][];
  private invoke: (endpointName: string, body: string, contentType: string) => Promise<string>;
  private client: any;

  constructor(config: SageMakerEmbeddingConfig) {
    if (!config.endpointName) {
      throw new Error('SageMakerEmbeddingProvider requires an `endpointName`');
    }
    this.endpointName = config.endpointName;
    this.region = config.region ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION;
    this.contentType = config.contentType ?? 'application/json';
    this.serialize = config.serialize ?? defaultSerialize;
    this.deserialize = config.deserialize ?? defaultDeserialize;
    this.invoke =
      config.invoke ?? ((name, body, ct) => this.defaultInvoke(name, body, ct));
  }

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const raw = await this.invoke(this.endpointName, this.serialize(texts), this.contentType);
    const vectors = this.deserialize(raw);
    if (vectors.length !== texts.length) {
      throw new Error(
        `SageMaker returned ${vectors.length} vectors for ${texts.length} inputs`,
      );
    }
    return vectors;
  }

  private async defaultInvoke(
    endpointName: string,
    body: string,
    contentType: string,
  ): Promise<string> {
    let mod: any;
    try {
      mod = await import('@aws-sdk/client-sagemaker-runtime');
    } catch {
      throw new Error(
        '@aws-sdk/client-sagemaker-runtime is not installed. Install it to use ' +
          'SageMakerEmbeddingProvider, or pass a custom `invoke`.',
      );
    }
    const { SageMakerRuntimeClient, InvokeEndpointCommand } = mod;
    this.client ??= new SageMakerRuntimeClient(this.region ? { region: this.region } : {});
    const res = await this.client.send(
      new InvokeEndpointCommand({
        EndpointName: endpointName,
        ContentType: contentType,
        Accept: 'application/json',
        Body: new TextEncoder().encode(body),
      }),
    );
    return new TextDecoder().decode(res.Body);
  }
}
