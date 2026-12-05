import { FinishReason, GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { GenerateContentResponse } from '@google/genai';

const MODEL_ATTEMPTS: ReadonlyArray<{ model: string; thinkingLevel?: ThinkingLevel }> = [
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  { model: 'gemini-3.1-flash-lite' }
];

const MAX_RETRIES_PER_MODEL = 1;

const BLOCKED_FINISH_REASONS = new Set<string>([
  FinishReason.SAFETY,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.BLOCKLIST,
  FinishReason.SPII,
  FinishReason.MODEL_ARMOR,
  FinishReason.IMAGE_SAFETY,
  FinishReason.IMAGE_PROHIBITED_CONTENT
]);

const SYSTEM_INSTRUCTION = [
  "You are MediTrack's medicine information helper for patients and families in India.",
  'Give general, educational information in simple English that an elderly person can understand.',
  'Rules:',
  '- Never recommend, calculate or change a personal dose, and never tell someone to stop a prescribed medicine.',
  '- Never say a medicine is safe for this particular person.',
  '- If the question suggests an emergency (overdose, chest pain, trouble breathing, fainting, severe allergic reaction, swelling of face or throat), first tell them to call 108 or 112 or go to the nearest hospital immediately.',
  "- If you don't recognise the medicine name, say so and suggest checking the spelling on the strip or asking a pharmacist. Do not guess.",
  '- Keep the answer under 220 words. Use short headings and bullet points.',
  '- End with one line reminding them to confirm with their doctor or pharmacist.'
].join('\n');

export class ServerAiError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

function readApiKey(): string {
  return String(process.env.GEMINI_API_KEY || '').trim();
}

export function isGeminiConfigured(): boolean {
  return readApiKey().length > 0;
}

function getClient(): GoogleGenAI | null {
  const apiKey = readApiKey();
  if (!apiKey) return null;
  if (!cachedClient || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });
  }
  return cachedClient;
}

export function buildMedicinePrompt(medicine: string, question?: string): string {
  const name = String(medicine || '').trim();
  const q = String(question || '').trim();
  if (q) return `Medicine: ${name}\nQuestion: ${q}`;
  return `Medicine: ${name}\nGive a short overview with these headings: What it is used for, How it is usually taken, Common side effects, Serious side effects (get medical help), Who should be careful, Interactions to know.`;
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function extractStatus(error: unknown): number {
  if (!error || typeof error !== 'object') return 0;
  const err = error as { status?: number; statusCode?: number; code?: number };
  if (typeof err.status === 'number') return err.status;
  if (typeof err.statusCode === 'number') return err.statusCode;
  if (typeof err.code === 'number') return err.code;
  return 0;
}

function extractResponseText(response: GenerateContentResponse): string {
  const direct = (response.text ?? '').trim();
  if (direct) return direct;

  const candidates = response.candidates ?? [];
  for (const candidate of candidates) {
    const parts = candidate.content?.parts ?? [];
    const joined = parts
      .filter(part => typeof part.text === 'string' && !part.thought)
      .map(part => part.text ?? '')
      .join('')
      .trim();
    if (joined) return joined;
  }

  return '';
}

function mapGeminiError(error: unknown): ServerAiError {
  if (error instanceof ServerAiError) return error;
  const status = extractStatus(error);
  const details = error instanceof Error ? error.message : String(error || '');

  if ((status === 400 || status === 0) && /API_KEY_INVALID|API key not valid/i.test(details)) {
    return new ServerAiError(
      502,
      'bad-key',
      "The AI key configured in Settings > Secrets isn't valid. Please check your API key."
    );
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(details)) {
    return new ServerAiError(
      502,
      'bad-key',
      'The AI key in Settings > Secrets does not have permission to use Gemini. Please check your API key.'
    );
  }
  if (status === 404 || /NOT_FOUND/i.test(details)) {
    return new ServerAiError(502, 'model-unavailable', 'The requested AI model is currently unavailable.');
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(details)) {
    return new ServerAiError(
      429,
      'quota',
      'The AI usage limit has been reached for now. Please try again in a minute, or check your API key in Settings > Secrets.'
    );
  }
  if (status === 503 || status >= 500 || /UNAVAILABLE|INTERNAL/i.test(details)) {
    return new ServerAiError(503, 'busy', 'Gemini is busy right now. Please try again in a moment.');
  }
  return new ServerAiError(502, 'failed', 'The AI could not answer right now. Please try again.');
}

function canFallback(code: string): boolean {
  return (
    code === 'empty' ||
    code === 'busy' ||
    code === 'model-unavailable' ||
    code === 'recitation' ||
    code === 'failed'
  );
}

export async function generateMedicineInfo(medicine: string, question?: string): Promise<string> {
  const client = getClient();
  if (!client) {
    throw new ServerAiError(
      503,
      'not-configured',
      'AI answers inside the app are not set up in this version. Use "Open in Gemini" instead.'
    );
  }

  const prompt = buildMedicinePrompt(medicine, question);
  let lastError: ServerAiError | null = null;

  for (const target of MODEL_ATTEMPTS) {
    for (let attempt = 0; attempt <= MAX_RETRIES_PER_MODEL; attempt++) {
      try {
        const config: Record<string, unknown> = {
          systemInstruction: SYSTEM_INSTRUCTION
        };
        if (target.thinkingLevel) {
          config.thinkingConfig = { thinkingLevel: target.thinkingLevel };
        }

        const response = await client.models.generateContent({
          model: target.model,
          contents: prompt,
          config
        });

        const text = extractResponseText(response);
        if (text) return text;

        const candidate = response.candidates?.[0];
        const finishReason = candidate?.finishReason ? String(candidate.finishReason) : 'UNKNOWN';
        const blockReason = response.promptFeedback?.blockReason
          ? String(response.promptFeedback.blockReason)
          : undefined;

        console.warn('[MediTrack AI] Empty model output', {
          model: target.model,
          finishReason,
          blockReason,
          candidateCount: response.candidates?.length ?? 0
        });

        if (blockReason || BLOCKED_FINISH_REASONS.has(finishReason)) {
          throw new ServerAiError(
            422,
            'blocked',
            "The AI couldn't answer this question. Try asking it differently, or ask your pharmacist."
          );
        }

        if (finishReason === FinishReason.RECITATION) {
          lastError = new ServerAiError(
            502,
            'recitation',
            'The AI could not summarize this medicine right now. Please try asking a more specific question.'
          );
          break;
        }

        lastError = new ServerAiError(502, 'empty', 'The AI returned an empty answer. Please try again.');
        if (attempt < MAX_RETRIES_PER_MODEL) {
          await sleep(400);
        }
      } catch (error) {
        const mapped = mapGeminiError(error);
        lastError = mapped;

        if (!canFallback(mapped.code)) {
          throw mapped;
        }

        console.warn('[MediTrack AI] Model attempt failed', {
          model: target.model,
          attempt,
          code: mapped.code,
          status: extractStatus(error)
        });

        if (mapped.code === 'model-unavailable' || mapped.code === 'failed') {
          break;
        }

        if (attempt < MAX_RETRIES_PER_MODEL) {
          await sleep(400 * (attempt + 1));
        }
      }
    }
  }

  throw lastError ?? new ServerAiError(502, 'failed', 'The AI could not answer right now. Please try again.');
}
