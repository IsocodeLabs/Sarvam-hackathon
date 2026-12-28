// Minimal offline OpenAI-compatible Groq stand-in for tests.
import { createServer } from 'node:http';

export async function startFakeGroq({ handler } = {}) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    requests.push({ path: req.url, headers: req.headers, body });
    if (handler) {
      const result = await handler(body, req, res);
      if (res.headersSent) return;
      if (result?.status && result.status !== 200) {
        res.writeHead(result.status, { 'content-type': 'application/json', ...(result.headers ?? {}) });
        res.end(JSON.stringify(result.body ?? { error: { code: 'mock_error' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }
    const content = body.response_format?.type === 'json_object'
      ? JSON.stringify({ ok: true })
      : 'Riya is here with your book.';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      model: body.model,
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 20, completion_tokens: 10 },
    }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((r) => server.close(r)),
  };
}
