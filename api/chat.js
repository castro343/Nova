// Vercel serverless endpoint. OPENAI_API_KEY must stay in Vercel Environment Variables.
export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
  const origin = req.headers.origin, host = req.headers.host;
  if (origin && host) { try { if (new URL(origin).host !== host) return res.status(403).json({ error: 'Request origin not allowed.' }); } catch { return res.status(403).json({ error: 'Invalid request origin.' }); } }
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: 'NOVA AI is not configured yet. Add OPENAI_API_KEY in Vercel project settings, then redeploy.' });
  const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const safeMessages = messages.slice(-12).filter(m => m && ['user','assistant'].includes(m.role) && typeof m.content === 'string' && m.content.trim());
  if (!safeMessages.length || safeMessages.some(m => m.content.length > 4000)) return res.status(400).json({ error: 'Please send a valid message under 4,000 characters.' });
  try {
    const upstream = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'gpt-4.1-mini', instructions: 'You are NOVA, a warm, intelligent, natural-sounding digital human companion. Speak conversationally and clearly. Keep replies concise and easy to say aloud. Avoid markdown, lists, emojis, and stage directions unless requested.', input: safeMessages, max_output_tokens: 300 }) });
    const payload = await upstream.json();
    if (!upstream.ok) { console.error('OpenAI API error:', upstream.status, payload?.error?.code || payload?.error?.type || 'unknown'); return res.status(upstream.status === 429 ? 429 : 502).json({ error: upstream.status === 429 ? 'NOVA is busy or API quota is unavailable. Check API billing and try again.' : 'NOVA could not reach its conversation engine. Please try again.' }); }
    const reply = (payload.output || []).flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('\n').trim();
    if (!reply) return res.status(502).json({ error: 'NOVA did not receive a usable reply. Please try again.' });
    return res.status(200).json({ reply });
  } catch (error) { console.error('NOVA upstream request failed:', error?.message || 'unknown error'); return res.status(502).json({ error: 'NOVA connection failed. Check your connection and try again.' }); }
}