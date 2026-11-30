// Local GroqCloud-compatible mock server on :54322 for testing AI Director, Tagger, and Evolve deterministically.
import http from 'http'

const PORT = 54322
const send = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

http
  .createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const json = body ? JSON.parse(body) : null
    const u = new URL(req.url, `http://127.0.0.1:${PORT}`)

    if (u.pathname === '/openai/v1/models') {
      return send(res, 200, {
        data: [
          { id: 'llama-3.1-8b-instant', active: true },
          { id: 'openai/gpt-oss-120b', active: true },
          { id: 'llama-3.3-70b-versatile', active: true }
        ]
      })
    }

    if (u.pathname === '/openai/v1/chat/completions') {
      const sys = json?.messages?.[0]?.content || ''
      const user = json?.messages?.[1]?.content || ''
      let content = '{}'

      if (sys.includes('taste & mood engine')) {
        const parsed = JSON.parse(user)
        const items = (parsed.tracks || []).map((t) => ({
          id: t.id,
          moods: ['nocturnal', 'hypnotic'],
          lang: /[\u0A00-\u0A7F]/.test(t.title) ? 'pa' : 'en',
          scene: 'Dim club lights sweeping over dark haze',
          vibe: { valence: 0.45, arousal: 0.72, darkness: 0.65, danceability: 0.8, romance: 0.25, aggression: 0.4, spirituality: 0.1 }
        }))
        content = JSON.stringify({ items })
      } else if (sys.includes('evolve a music visualizer')) {
        content = JSON.stringify({
          recipes: [
            { world: 'afterlife', section: 'drop', look: { monolithAmt: 0.9, floorAmt: 0.55, liquidAmt: 0.4, beams: { rig: 8, amt: 0.85 } } },
            { world: 'velvet', section: 'verse', look: { coverAmt: 0.75, prismAmt: 0.45, bokehAmt: 0.4 } },
            { world: 'euphoria', section: 'drop', look: { emberAmt: 0.7, horizonAmt: 0.5, floorAmt: 0.45, beams: { rig: 0, amt: 0.9 } } }
          ],
          lyricPresets: [
            { name: 'velvet-drift', y: 18, blur: 6, scale: 0.94, track: 0.04, glow: 0.35 },
            { name: 'monolith-drop', y: -14, blur: 3, scale: 1.04, track: 0.02, glow: 0.2 }
          ]
        })
      } else {
        // Show Director brief
        content = JSON.stringify({
          read: 'Focused, luminous nocturnal concert arc with clean silhouette staging.',
          references: ['Afterlife sphere projection + haze', '35mm editorial lyric title cards'],
          world: 'afterlife',
          font: 'sans',
          grade: { dark: 0.78, desat: 0.15, grain: 0.045, bloom: 0.85 },
          sections: {
            verse: { elements: { monolithAmt: 0.75, liquidAmt: 0.35, coverAmt: 0.2 }, beams: { rig: 5, amt: 0.45 }, strobe: 'off', lyric: { mode: 'line', style: 'blur', layout: 'lower' } },
            build: { elements: { eclipseAmt: 0.85, floorAmt: 0.5 }, beams: { rig: 4, amt: 0.5 }, strobe: 'eighth', lyric: { mode: 'line', style: 'kicker', layout: 'center' } },
            drop: { elements: { monolithAmt: 0.9, floorAmt: 0.65, prismAmt: 0.35 }, beams: { rig: 8, amt: 0.95 }, strobe: 'beat', lyric: { mode: 'impact', style: 'slam', layout: 'center' } },
            break: { elements: { auroraAmt: 0.5, coverAmt: 0.35 }, beams: null, strobe: 'off', lyric: { mode: 'cinema', style: 'blur', layout: 'lower' } }
          },
          emphasis: ['tonight', 'forever', 'fire'],
          moments: [{ t: 32, fx: 'eclipse', why: 'drop impact' }],
          avoid: ['rainbow', 'clutter']
        })
      }

      return send(res, 200, {
        usage: { total_tokens: 420 },
        choices: [{ message: { content } }]
      })
    }

    send(res, 404, { error: 'not found' })
  })
  .listen(PORT, '127.0.0.1', () => console.log(`mock groq on ${PORT}`))
