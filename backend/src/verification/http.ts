import { Agent, ProxyAgent, request, type Dispatcher } from 'undici';
import type { HttpResponse, RequestPlan } from './types.ts';

const MAX_BYTES = 10 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const strictAgent = new Agent({ connect: { rejectUnauthorized: true }, keepAliveTimeout: 10_000 });
const insecureAgent = new Agent({ connect: { rejectUnauthorized: false }, keepAliveTimeout: 10_000 });
const proxies = new Map<string, ProxyAgent>();

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly kind: 'UNREACHABLE' | 'ERROR',
  ) {
    super(message);
  }
}

/** Fetches an official receipt URL. No redirects are followed (prevents being bounced to other hosts). */
export async function fetchReceipt(plan: RequestPlan, opts: { timeoutMs: number; proxy?: string | null }): Promise<HttpResponse> {
  const insecure = plan.tls === 'insecure';
  let dispatcher: Dispatcher = insecure ? insecureAgent : strictAgent;
  if (opts.proxy) {
    const key = `${opts.proxy}|${insecure}`;
    if (!proxies.has(key)) proxies.set(key, new ProxyAgent({ uri: opts.proxy, requestTls: { rejectUnauthorized: !insecure } }));
    dispatcher = proxies.get(key)!;
  }
  try {
    const res = await request(plan.url, {
      method: plan.method ?? 'GET',
      headers: { 'user-agent': UA, accept: '*/*', 'accept-language': 'en-US,en;q=0.9', ...(plan.headers ?? {}) },
      body: plan.body,
      dispatcher,
      headersTimeout: opts.timeoutMs,
      bodyTimeout: opts.timeoutMs,
      signal: AbortSignal.timeout(opts.timeoutMs + 2_000),
    });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += (chunk as Buffer).length;
      if (size > MAX_BYTES) {
        res.body.destroy();
        throw new UpstreamError('Receipt too large', 'ERROR');
      }
      chunks.push(chunk as Buffer);
    }
    const ct = res.headers['content-type'];
    return { status: res.statusCode, contentType: (Array.isArray(ct) ? ct[0] : ct) ?? '', body: Buffer.concat(chunks), url: plan.url };
  } catch (e) {
    if (e instanceof UpstreamError) throw e;
    const code = (e as { code?: string }).code ?? (e as Error).name;
    throw new UpstreamError(`${code}: ${(e as Error).message}`, 'UNREACHABLE');
  }
}
