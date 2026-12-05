// "Ask AI" about a medicine, answered via the MediTrack server Gemini endpoint.
const API_ENDPOINT = '/api/ai/medicine';
const STATUS_ENDPOINT = '/api/ai/status';
const CACHE_KEY = 'meditrack_ai_cache_v1';
const CACHE_DAYS = 7;
const MAX_CACHE = 40;
const TIMEOUT_MS = 35000;

let serverAvailable = true;

async function refreshAvailability() {
  try {
    const response = await fetch(STATUS_ENDPOINT, { headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    const data = await response.json().catch(() => null);
    if (data && typeof data.available === 'boolean') {
      serverAvailable = data.available;
    }
  } catch {
    // Keep default so user attempts still get a clear online/offline error.
  }
}

if (typeof window !== 'undefined') {
  refreshAvailability();
}

export class AiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function aiAvailable() { return serverAvailable; }

export function buildPrompt(medicine, question) {
  const name = String(medicine || '').trim();
  const q = String(question || '').trim();
  if (q) return `Medicine: ${name}\nQuestion: ${q}`;
  return `Medicine: ${name}\nGive a short overview with these headings: What it is used for, How it is usually taken, Common side effects, Serious side effects (get medical help), Who should be careful, Interactions to know.`;
}

function loadCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { return {}; } }
function saveCache(cache) {
  const entries = Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_CACHE);
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries))); } catch { /* storage full */ }
}
const cacheKey = prompt => prompt.toLowerCase().replace(/\s+/g, ' ').trim();

// Returns { text, cached }. Throws AiError with a friendly message.
export async function askAI(medicine, question, { signal } = {}) {
  const cleanMedicine = String(medicine || '').trim();
  const cleanQuestion = String(question || '').trim();
  if (!cleanMedicine) throw new AiError('no-medicine', 'Enter a medicine name first.');

  const prompt = buildPrompt(cleanMedicine, cleanQuestion);
  const key = cacheKey(prompt);
  const cache = loadCache();
  const hit = cache[key];
  if (hit && Date.now() - hit.at < CACHE_DAYS * 86400000) return { text: hit.text, cached: true };

  if (!navigator.onLine) throw new AiError('offline', 'No internet connection. Connect to the internet and try again.');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), TIMEOUT_MS);
  const onAbort = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    let response;
    try {
      response = await fetch(API_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ medicine: cleanMedicine, question: cleanQuestion }),
        signal: controller.signal
      });
    } catch {
      if (signal?.aborted) throw new AiError('cancelled', 'Cancelled.');
      if (controller.signal.aborted) throw new AiError('timeout', 'The AI took too long to answer. Please try again.');
      throw new AiError('offline', 'Could not reach the AI service. Check your internet connection and try again.');
    }

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const data = isJson ? await response.json().catch(() => null) : null;

    if (!response.ok) {
      const code = data?.error?.code || 'failed';
      const message = data?.error?.message || `The AI could not answer (error ${response.status}). Please try again.`;
      if (code === 'not-configured') serverAvailable = false;
      throw new AiError(code, message);
    }

    if (!isJson || !data) {
      serverAvailable = false;
      throw new AiError('not-configured', 'AI answers inside the app are not set up in this version. Use "Open in Gemini" instead.');
    }

    const text = String(data.text || '').trim();
    if (!text) {
      throw new AiError('empty', 'The AI returned an empty answer. Please try again.');
    }

    serverAvailable = true;
    cache[key] = { text, at: Date.now() };
    saveCache(cache);
    return { text, cached: false };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// Turns the AI's simple Markdown into safe HTML (everything is escaped first).
export function renderAnswer(markdown) {
  const escape = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inline = s => escape(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>');
  const out = [];
  let list = false;
  const closeList = () => { if (list) { out.push('</ul>'); list = false; } };
  for (const raw of String(markdown).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (heading) { closeList(); out.push(`<h4>${inline(heading[1])}</h4>`); }
    else if (bullet) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(bullet[1])}</li>`); }
    else if (/^\*\*[^*]+\*\*:?$/.test(line)) { closeList(); out.push(`<h4>${inline(line.replace(/^\*\*|\*\*:?$/g, ''))}</h4>`); }
    else { closeList(); out.push(`<p>${inline(line)}</p>`); }
  }
  closeList();
  return out.join('');
}
