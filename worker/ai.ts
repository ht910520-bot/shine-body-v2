import type { AiFoodAnalysis } from '../shared/types';
import { extractJsonFromModelText, normalizeAiFoodResult } from '../shared/validation';
import type { AiBinding, AiChatMessage, AiRunResponse } from './types';

export interface AiConfig {
  ai: AiBinding;
  visionModel: string;
  visionFallbackModels: string;
  textModel: string;
}

const SYSTEM_PROMPT = [
  '你是專業的台灣營養師與飲食熱量估算助手。',
  '請一律使用繁體中文（zh-TW）回覆，且只輸出單一 JSON 物件，不要輸出多餘解釋或 Markdown。',
  'JSON 格式必須精確包含以下欄位：',
  '{"name":"食物名稱","calories":數字,"protein":數字,"carbs":數字,"fat":數字,"confidence":"high"|"medium"|"low","notes":"簡短估計說明"}',
  'calories 為總大卡(kcal)，protein/carbs/fat 為克數(g)。所有數值必須是非負數字。',
].join('\n');

function extractModelText(res: AiRunResponse | string): string {
  if (typeof res === 'string') return res;
  if (typeof res.response === 'string' && res.response.trim().length > 0) {
    return res.response;
  }
  const content = res.choices?.[0]?.message?.content;
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('\n');
  }
  throw new Error('Empty model response');
}

function parseModelList(primary: string, fallbacks: string): string[] {
  const list = [
    primary,
    ...fallbacks
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ].filter(Boolean);
  return Array.from(new Set(list));
}

export function normalizeImageDataUrl(rawImageBase64: string): string | null {
  const trimmed = rawImageBase64.trim();
  if (!trimmed) return null;

  const dataUrlMatch = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    trimmed,
  );
  if (dataUrlMatch) {
    const mime = dataUrlMatch[1]!.toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1]!.toLowerCase();
    const b64 = dataUrlMatch[2]!.replace(/\s+/g, '');
    if (!b64) return null;
    return `data:${mime};base64,${b64}`;
  }

  // Raw base64 payload without data URL prefix -> wrap as JPEG data URL
  const compact = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length < 16) {
    return null;
  }
  return `data:image/jpeg;base64,${compact}`;
}

async function runWithFallback(
  ai: AiBinding,
  models: string[],
  messages: AiChatMessage[],
): Promise<AiFoodAnalysis> {
  let lastError: unknown = new Error('No AI models configured');

  for (const model of models) {
    try {
      const output = await ai.run(model, {
        messages,
        max_tokens: 512,
        temperature: 0.2,
      });
      const text = extractModelText(output);
      const parsed = extractJsonFromModelText(text);
      return normalizeAiFoodResult(parsed);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('All AI models failed');
}

export async function analyzeFoodPhoto(
  config: AiConfig,
  imageDataUrl: string,
  hint?: string,
): Promise<AiFoodAnalysis> {
  const userText = hint && hint.trim()
    ? `請分析這張食物照片的營養與熱量。使用者補充提示：${hint.trim()}。請僅回傳 JSON。`
    : '請分析這張食物照片中的餐點名稱、熱量（大卡）與三大營養素（蛋白質、碳水化合物、脂肪，單位克）。請僅回傳 JSON。';

  const messages: AiChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        { type: 'text', text: userText },
        { type: 'image_url', image_url: { url: imageDataUrl } },
      ],
    },
  ];

  const models = parseModelList(config.visionModel, config.visionFallbackModels);
  return runWithFallback(config.ai, models, messages);
}

export async function analyzeFoodText(
  config: AiConfig,
  description: string,
): Promise<AiFoodAnalysis> {
  const messages: AiChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `請估算以下飲食描述的餐點名稱、總熱量（大卡）與三大營養素（蛋白質、碳水化合物、脂肪，單位克）：\n${description.trim()}\n請僅回傳 JSON。`,
    },
  ];

  const models = parseModelList(config.textModel, config.visionFallbackModels);
  return runWithFallback(config.ai, models, messages);
}
