// Подключение моделей. Один формат — OpenAI Responses API: его поддерживают OpenAI и Yandex AI Studio.
// Провайдер, модели и резерв выбираются в CRM («AI-менеджер» → «Модели»); ключи — только в .env на сервере.
//
// Сеть: OpenAI из России недоступен, поэтому адрес API задаётся в .env (OPENAI_BASE_URL) — это может быть
// зарубежный узел-посредник (docs/ai-manager/01-architecture.md, раздел 9). Узел проверяет заголовок X-Relay-Key.
import { db } from '@/lib/db';
import { aiSettings, type AiSettings, type ProviderName } from './settings';

export type LlmInput = { role: 'user' | 'assistant'; content: string };
export type LlmRequest = {
  purpose: 'reply' | 'analyze' | 'test';
  instructions: string;
  input: LlmInput[];
  /** Строгий JSON по схеме (структурированный ответ). */
  schema?: { name: string; schema: Record<string, unknown> };
  maxOutputTokens?: number;
  channel?: string | null;
  /** Принудительно этот провайдер (проверка подключения). */
  provider?: ProviderName;
};
export type LlmResult = { text: string; provider: ProviderName; model: string; tokensIn: number; tokensOut: number; costKop: number; ms: number };

type ProviderConf = { name: ProviderName; base: string; headers: Record<string, string>; model: (name: string) => string };

/** Настройки провайдера из окружения. null — ключ не задан. */
export function providerConf(p: ProviderName): ProviderConf | null {
  const relay: Record<string, string> = process.env.AI_RELAY_KEY ? { 'X-Relay-Key': process.env.AI_RELAY_KEY } : {};
  if (p === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    if (!key) return null;
    return {
      name: 'openai',
      base: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
      headers: { Authorization: `Bearer ${key}`, ...relay, ...(process.env.OPENAI_PROJECT ? { 'OpenAI-Project': process.env.OPENAI_PROJECT } : {}) } as Record<string, string>,
      model: (m) => m,
    };
  }
  const key = process.env.YANDEX_API_KEY, folder = process.env.YANDEX_FOLDER_ID;
  if (!key || !folder) return null;
  return {
    name: 'yandex',
    base: (process.env.YANDEX_BASE_URL || 'https://llm.api.cloud.yandex.net/v1').replace(/\/$/, ''),
    headers: { Authorization: `Api-Key ${key}`, 'OpenAI-Project': folder },
    // В Яндексе модель указывается адресом каталога: gpt://<каталог>/yandexgpt/latest.
    model: (m) => (m.includes('://') ? m : `gpt://${folder}/${m}`),
  };
}

export const providerReady = (p: ProviderName) => providerConf(p) !== null;

export class LlmError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status?: number) {
    super(message);
  }
}

/** Расход за сегодня и за месяц (копейки), по московскому времени. */
export async function spent() {
  const today = mskDay();
  const [day, month] = await Promise.all([
    db.aiUsage.aggregate({ where: { day: today }, _sum: { costKop: true } }),
    db.aiUsage.aggregate({ where: { day: { startsWith: today.slice(0, 7) } }, _sum: { costKop: true } }),
  ]);
  return { dayKop: day._sum.costKop ?? 0, monthKop: month._sum.costKop ?? 0 };
}

export const mskDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

export function costKop(prices: AiSettings['prices'], model: string, tokensIn: number, tokensOut: number) {
  const p = prices[model];
  if (!p) return 0;
  return Math.round((tokensIn * p.inKop + tokensOut * p.outKop) / 1_000_000);
}

/**
 * Запрос к модели: основной провайдер, при сбое — резервный. Проверяет лимиты расходов,
 * повторяет временные ошибки (429, 5xx, обрыв сети) и записывает расход.
 */
export async function complete(req: LlmRequest): Promise<LlmResult> {
  const s = await aiSettings();
  if (req.purpose !== 'test') {
    const { dayKop, monthKop } = await spent();
    if (s.limits.dayKop && dayKop >= s.limits.dayKop) throw new LlmError('Достигнут дневной лимит расходов на AI', false);
    if (s.limits.monthKop && monthKop >= s.limits.monthKop) throw new LlmError('Достигнут месячный лимит расходов на AI', false);
  }
  const order: ProviderName[] = req.provider ? [req.provider] : [s.models.provider, ...(s.models.fallback && s.models.fallback !== s.models.provider ? [s.models.fallback] : [])];
  const errors: string[] = [];
  for (const p of order) {
    const conf = providerConf(p);
    if (!conf) { errors.push(`${p}: не задан ключ`); continue; }
    const model = req.purpose === 'analyze' ? s.models[p].analyze : s.models[p].reply;
    try {
      const r = await withRetry(() => callResponses(conf, model, req, s.models.temperature));
      const cost = costKop(s.prices, model, r.tokensIn, r.tokensOut);
      await recordUsage(p, model, req.purpose, req.channel ?? '', r.tokensIn, r.tokensOut, cost);
      return { ...r, provider: p, model, costKop: cost };
    } catch (e) {
      errors.push(`${p}: ${e instanceof Error ? e.message : e}`);
    }
  }
  throw new LlmError(`Модель недоступна — ${errors.join('; ')}`, true);
}

async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !(e instanceof LlmError) || !e.retryable) throw e;
      await new Promise((r) => setTimeout(r, 800 * 2 ** (i - 1)));
    }
  }
}

type ResponsesOut = {
  output_text?: string;
  output?: { type: string; content?: { type: string; text?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string } | null;
};

/** Текст ответа Responses API: поле output_text (SDK) или сборка из output[].content[]. */
export function responseText(r: ResponsesOut): string {
  if (typeof r.output_text === 'string' && r.output_text) return r.output_text;
  return (r.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text' && c.text).map((c) => c.text).join('');
}

async function callResponses(conf: ProviderConf, model: string, req: LlmRequest, temperature: number) {
  const started = Date.now();
  const body: Record<string, unknown> = {
    model: conf.model(model),
    instructions: req.instructions,
    input: req.input.map((m) => ({ role: m.role, content: m.content })),
    max_output_tokens: req.maxOutputTokens ?? 800,
    store: false, // переписку у провайдера не храним
  };
  // У рассуждающих моделей OpenAI температура не настраивается; рассуждение — короткое (ответ клиенту, не задача).
  if (conf.name === 'openai') body.reasoning = { effort: req.purpose === 'analyze' ? 'none' : 'low' };
  else body.temperature = temperature;
  if (req.schema) body.text = { format: { type: 'json_schema', name: req.schema.name, schema: req.schema.schema, strict: true } };
  let res: Response;
  try {
    res = await fetch(`${conf.base}/responses`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...conf.headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw new LlmError(`нет связи (${e instanceof Error ? e.message : e})`, true);
  }
  const data = (await res.json().catch(() => ({}))) as ResponsesOut;
  if (!res.ok) {
    const msg = data.error?.message ?? `HTTP ${res.status}`;
    throw new LlmError(msg.slice(0, 300), res.status === 429 || res.status >= 500, res.status);
  }
  const text = responseText(data);
  if (!text) throw new LlmError('пустой ответ модели', true);
  return { text, tokensIn: data.usage?.input_tokens ?? 0, tokensOut: data.usage?.output_tokens ?? 0, ms: Date.now() - started };
}

async function recordUsage(provider: string, model: string, purpose: string, channel: string, tokensIn: number, tokensOut: number, cost: number) {
  const day = mskDay();
  await db.aiUsage.upsert({
    where: { day_provider_model_purpose_channel: { day, provider, model, purpose, channel } },
    create: { day, provider, model, purpose, channel, calls: 1, tokensIn, tokensOut, costKop: cost },
    update: { calls: { increment: 1 }, tokensIn: { increment: tokensIn }, tokensOut: { increment: tokensOut }, costKop: { increment: cost } },
  });
}

/** Эмбеддинги для базы знаний (поиск похожих фрагментов). */
export async function embed(texts: string[], kind: 'doc' | 'query' = 'doc'): Promise<{ vectors: number[][]; model: string }> {
  const s = await aiSettings();
  const p = s.models.provider;
  const conf = providerConf(p);
  if (!conf) throw new LlmError(`${p}: не задан ключ`, false);
  let model = s.models[p].embed;
  // У Яндекса для документов и запросов разные модели.
  if (p === 'yandex') model = model.replace(kind === 'query' ? 'text-search-doc' : 'text-search-query', kind === 'query' ? 'text-search-query' : 'text-search-doc');
  const uri = p === 'yandex' ? (model.includes('://') ? model : `emb://${process.env.YANDEX_FOLDER_ID}/${model}`) : model;
  const res = await fetch(`${conf.base}/embeddings`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...conf.headers }, body: JSON.stringify({ model: uri, input: texts }), signal: AbortSignal.timeout(60_000) });
  const data = (await res.json().catch(() => ({}))) as { data?: { embedding: number[] }[]; usage?: { prompt_tokens?: number }; error?: { message?: string } };
  if (!res.ok || !data.data) throw new LlmError(data.error?.message ?? `HTTP ${res.status}`, res.status === 429 || res.status >= 500, res.status);
  const tokens = data.usage?.prompt_tokens ?? 0;
  await recordUsage(p, model, 'embed', '', tokens, 0, costKop(s.prices, model, tokens, 0));
  return { vectors: data.data.map((d) => d.embedding), model: `${p}:${model}` };
}

/** Проверка подключения: короткий запрос к выбранному провайдеру. */
export async function ping(p: ProviderName) {
  const r = await complete({ purpose: 'test', provider: p, instructions: 'Ответь одним словом.', input: [{ role: 'user', content: 'Скажи «готово».' }], maxOutputTokens: 300 });
  return `${r.model}: «${r.text.trim().slice(0, 40)}», ${r.ms} мс`;
}
