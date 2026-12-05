import express from 'express';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateMedicineInfo, isGeminiConfigured, ServerAiError } from './server/gemini.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const MAX_MEDICINE_LEN = 100;
const MAX_QUESTION_LEN = 300;

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.use((err: unknown, req: Request, res: Response, next: (err?: unknown) => void) => {
    if (req.path.startsWith('/api/') && err instanceof SyntaxError) {
      return res.status(400).json({
        error: { code: 'bad-request', message: 'Malformed request body.' }
      });
    }
    return next(err);
  });

  app.get('/api/ai/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ available: isGeminiConfigured() });
  });

  app.post('/api/ai/medicine', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const medicine = typeof body.medicine === 'string' ? body.medicine.trim() : '';
    const question = typeof body.question === 'string' ? body.question.trim() : '';

    if (!medicine) {
      return res.status(400).json({
        error: { code: 'no-medicine', message: 'Enter a medicine name first.' }
      });
    }
    if (medicine.length > MAX_MEDICINE_LEN) {
      return res.status(400).json({
        error: { code: 'validation', message: 'Medicine name is too long.' }
      });
    }
    if (question.length > MAX_QUESTION_LEN) {
      return res.status(400).json({
        error: { code: 'validation', message: 'Question is too long.' }
      });
    }

    try {
      const text = await generateMedicineInfo(medicine, question);
      return res.json({ text });
    } catch (error) {
      if (error instanceof ServerAiError) {
        return res.status(error.statusCode).json({
          error: { code: error.code, message: error.message }
        });
      }
      console.error('Unexpected AI endpoint error:', error);
      return res.status(500).json({
        error: { code: 'failed', message: 'The AI could not answer right now. Please try again.' }
      });
    }
  });

  app.all('/api/{*splat}', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({
      error: { code: 'not-found', message: 'API endpoint not found.' }
    });
  });

  const distDir = path.join(__dirname, 'dist');
  let useViteDev = process.env.NODE_ENV !== 'production';

  if (useViteDev) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa'
      });
      app.use(vite.middlewares);
    } catch {
      useViteDev = false;
    }
  }

  if (!useViteDev) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`MediTrack server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch(error => {
  console.error('Failed to start MediTrack server:', error);
  process.exit(1);
});
