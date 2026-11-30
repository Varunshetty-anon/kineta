// kineta-ai — GroqCloud proxy for signed-in Kineta users.
// The Groq key lives ONLY in this function's secrets (Dashboard > Edge Functions > Secrets: GROQ_API_KEY).
// The app never sees it: it calls this function with the user's own Supabase session token.
//   GET  /kineta-ai/models            -> available models
//   POST /kineta-ai/chat/completions  -> chat completion (model allow-list, token cap)
const GROQ = 'https://api.groq.com/openai/v1'
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const ALLOWED =
  /^(llama-3\.1-8b-instant|llama-3\.3-70b-versatile|openai\/gpt-oss-(20b|120b)|moonshotai\/kimi-k2-instruct(-0905)?|qwen\/qwen3-32b|meta-llama\/llama-4-scout-17b-16e-instruct)$/

// "Verify JWT" is OFF (Supabase's recommendation for the new API keys), so the token is verified here by asking
// Supabase Auth who it belongs to; a forged or expired token is rejected. Valid tokens are cached for 5 minutes.
const seen = new Map<string, number>()
async function userOf(req: Request): Promise<boolean> {
  const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (tok.split('.').length !== 3) return false
  const exp = seen.get(tok)
  if (exp && exp > Date.now()) return true
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${tok}`, apikey: Deno.env.get('SUPABASE_ANON_KEY') || '' }
  })
  if (!r.ok) return false
  const u = await r.json().catch(() => null)
  if (!u?.id) return false
  if (seen.size > 2000) seen.clear()
  seen.set(tok, Date.now() + 5 * 60 * 1000)
  return true
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (!(await userOf(req))) return json({ error: 'sign in required' }, 401)
  const key = Deno.env.get('GROQ_API_KEY')
  if (!key) return json({ error: 'GROQ_API_KEY secret is not set on this function' }, 503)
  const path = new URL(req.url).pathname.replace(/^.*\/kineta-ai/, '') || '/'

  if (req.method === 'GET' && path === '/models') {
    const r = await fetch(`${GROQ}/models`, { headers: { Authorization: `Bearer ${key}` } })
    return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': 'application/json' } })
  }
  if (req.method === 'POST' && path === '/chat/completions') {
    const body = await req.json().catch(() => null)
    if (!body || !ALLOWED.test(String(body.model || ''))) return json({ error: 'model not allowed' }, 400)
    body.max_completion_tokens = Math.min(Number(body.max_completion_tokens || 2000), 4000)
    delete body.stream
    const r = await fetch(`${GROQ}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': 'application/json' } })
  }
  return json({ error: 'not found' }, 404)
})
