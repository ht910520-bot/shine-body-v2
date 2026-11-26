import type { AiFoodAnalysis } from '../shared/types';
import { extractJsonFromModelText, normalizeAiFoodResult } from '../shared/validation';
import type { AiBinding, AiChatMessage, AiRunResponse } from './types';

export const DEFAULT_VISION_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
export const DEFAULT_VISION_FALLBACK_MODELS =
  '@cf/google/gemma-4-26b-a4b-it,@cf/mistralai/mistral-small-3.1-24b-instruct';
export const DEFAULT_TEXT_MODEL = '@cf/google/gemma-4-26b-a4b-it';

export interface AiConfig {
  ai: AiBinding;
  visionModel: string;
  visionFallbackModels: string;
  textModel: string;
}

const SYSTEM_PROMPT = [
  '你是專業的台灣營養師與飲食熱量估算助手，專精台灣外食、便當、夜市小吃與餐廳料理的實際份量與熱量評估。',
  '請一律使用繁體中文（zh-TW）回覆，且只輸出單一 JSON 物件，嚴禁輸出 Markdown、程式碼區塊或任何多餘解釋。',
  '估算原則（務必嚴格遵守）：',
  '1. 以台灣外食、餐廳與便當店的「真實實際份量」估算，切勿使用減脂餐、小份量或家庭少油少鹽的保守份量。',
  '2. 只要該料理通常含有或照片中可見，即使使用者未明講，也必須計入：烹調用油、炒菜油、炸衣／裹粉、滷汁、勾芡、淋醬、沙拉醬、配菜油脂，以及白飯／麵條／冬粉等主食。',
  '3. 寧可如實偏高，絕不低估。當份量或油脂不確定時，請取合理區間的「中偏上」估計值（不要取最小值，也不要取極端離譜值）。',
  '4. 請先拆解餐點中的每一個可辨識組成項目（例如：排骨、白飯、配菜、滷汁／醬、烹調油等），逐項估算可食用重量（grams，克）、熱量（calories，大卡）與三大營養素（protein、carbs、fat，克）。',
  '5. 頂層的 calories、protein、carbs、fat 為整份餐點的總計，應與 items 各項加總一致。只要餐點有可拆解的組成，items 必須為非空陣列。',
  '6. 油脂與醬汁不可高估：只估算「食物實際吸收或淋在飯上的油量」。一般便當炒菜／淋油約 8–15 克；油炸排骨的裹粉吸油再另計約 8–15 克即可。滷汁、醬油、勾芡大部分是水分，同重量熱量遠低於純油，禁止把 30–50 克滷汁當成 50 克油（約 450 kcal）。已含在炸物或炒菜裡的油不要再重複加一大份「烹調油」。',
  '7. 校準：台灣便當店常見的排骨便當、雞腿便當（炸排骨或雞腿含炸衣可食約 150–180 克，加上滿飯約 250–300 克、配菜與醬汁用油）總熱量多在約 800–1000 kcal。排骨不要估成 120 克以下的薄小份。若加總明顯低於 800 或高於 1150，請重新檢視份量與油脂假設後再輸出。',
  'JSON 格式必須精確使用以下鍵名：',
  '{"name":"餐點名稱","calories":0,"protein":0,"carbs":0,"fat":0,"confidence":"high"|"medium"|"low","notes":"簡短說明（可提份量假設）","items":[{"name":"白飯","grams":280,"calories":420,"protein":7,"carbs":92,"fat":1}]}',
  '所有數值必須是非負數字，不可為字串或 null。',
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

export function parseModelList(...sources: string[]): string[] {
  const list: string[] = [];
  for (const source of sources) {
    if (!source) continue;
    for (const part of source.split(',')) {
      const trimmed = part.trim();
      if (trimmed) list.push(trimmed);
    }
  }
  return Array.from(new Set(list));
}

export function normalizeImageDataUrl(rawImageBase64: string): string | null {
  const trimmed = rawImageBase64.trim();
  if (!trimmed) return null;

  const dataUrlMatch = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    trimmed,
  );
  if (dataUrlMatch) {
    const mime =
      dataUrlMatch[1]!.toLowerCase() === 'image/jpg'
        ? 'image/jpeg'
        : dataUrlMatch[1]!.toLowerCase();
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
        max_tokens: 1536,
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
  const userText =
    hint && hint.trim()
      ? `請分析這張食物照片的餐點組成、份量（克）、熱量與三大營養素。以台灣外食／便當實際份量估算，含飯、醬與油。使用者補充提示：${hint.trim()}。請僅回傳 JSON。`
      : '請分析這張食物照片中的餐點名稱、各項食材組成、可食重量（克）、總熱量（大卡）與三大營養素（蛋白質、碳水化合物、脂肪，單位克）。以台灣外食／便當實際份量估算，含飯、醬與油。請僅回傳 JSON。';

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

  const models = parseModelList(
    config.visionModel || DEFAULT_VISION_MODEL,
    config.visionFallbackModels || DEFAULT_VISION_FALLBACK_MODELS,
  );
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
      content: `請估算以下飲食描述的餐點名稱、各項組成與可食重量（克）、總熱量（大卡）與三大營養素（蛋白質、碳水化合物、脂肪，單位克）。以台灣外食／便當實際份量估算，含飯、醬與油：\n${description.trim()}\n請僅回傳 JSON。`,
    },
  ];

  const models = parseModelList(
    config.textModel || DEFAULT_TEXT_MODEL,
    config.visionModel || DEFAULT_VISION_MODEL,
    config.visionFallbackModels || DEFAULT_VISION_FALLBACK_MODELS,
  );
  return runWithFallback(config.ai, models, messages);
}
