/**
 * OnlineDiscoveryService — 100% Full-Length Multi-Genre Music Discovery & Living Crate
 *
 * Fetches full-length tracks (75s–390s, starting at 0:00) via Audius Discovery Providers
 * across Electronic, Hip-Hop, Pop, Rock, Romantic/R&B, and Acoustic crates so Show Mode
 * plays complete songs with true 0:00 lyric sync and DJ Mode has rich beat-drop transitions.
 * Falls back cleanly to 30s iTunes previews ONLY when explicitly searched as fallback, and
 * upgrades offline showcase synthesis to full 92-second multi-section arrangements.
 */

const AUDIUS_GENRES = {
  ELECTRONIC: ['Electronic', 'House', 'Techno', 'Dubstep'],
  HIP_HOP: ['Hip-Hop/Rap', 'Trap'],
  POP: ['Pop', 'Dance'],
  ROCK: ['Rock', 'Alternative', 'Punk'],
  ROMANTIC: ['R&B/Soul', 'Ambient'],
  ACOUSTIC: ['Acoustic', 'Folk']
}

const GENRE_QUERIES = {
  ELECTRONIC: [
    'Fred again',
    'Disclosure',
    'RÜFÜS DU SOL',
    'Odesza',
    'Skrillex',
    'Dom Dolla',
    'Peggy Gou',
    'Anyma',
    'Martin Garrix',
    'Zedd',
    'Calvin Harris',
    'Lane 8',
    'Kaskade',
    'Flume',
    'RL Grime',
    'ISOxo',
    'Knock2',
    'Porter Robinson',
    'Bicep',
    'Gorgon City'
  ],
  HIP_HOP: [
    'Travis Scott',
    'Kendrick Lamar',
    'Drake',
    'Metro Boomin',
    'The Weeknd',
    'Future',
    'Playboi Carti',
    'J. Cole',
    'A$AP Rocky',
    'SZA',
    'Kanye West',
    '21 Savage',
    'Don Toliver',
    'Kaytranada',
    'Baby Keem',
    'Post Malone',
    'Central Cee',
    'Denzel Curry',
    'Vince Staples',
    'Mac Miller'
  ],
  POP: [
    'Dua Lipa',
    'Billie Eilish',
    'Sabrina Carpenter',
    'Bruno Mars',
    'Taylor Swift',
    'Ariana Grande',
    'Harry Styles',
    'Chappell Roan',
    'Olivia Rodrigo',
    'Tate McRae',
    'Charli XCX',
    'Sia',
    'Khalid',
    'Halsey',
    'Tame Impala',
    'M83',
    'Lorde',
    'Glass Animals',
    'Troye Sivan',
    'PinkPantheress'
  ],
  ROCK: [
    'Linkin Park',
    'Arctic Monkeys',
    'Bring Me The Horizon',
    'Paramore',
    'Nirvana',
    'Foo Fighters',
    'Radiohead',
    'Muse',
    'The Killers',
    'Green Day',
    'Deftones',
    'Turnstile',
    'Sleep Token',
    'Bad Omens',
    'Queens of the Stone Age',
    'The Strokes',
    'Royal Blood',
    'Tame Impala rock',
    'Imagine Dragons',
    'Fall Out Boy'
  ],
  ROMANTIC: [
    'Frank Ocean',
    'Lana Del Rey',
    'Cigarettes After Sex',
    'Joji',
    'Daniel Caesar',
    'Giveon',
    'Hozier',
    'Adele',
    'Brent Faiyaz',
    'Summer Walker',
    'Kali Uchis',
    'Steve Lacy',
    'FKA twigs',
    'James Blake',
    'Arijit Singh',
    'Sampha',
    'Mac Ayres',
    'Bruno Major',
    'SnoH Aalegra',
    'Tems'
  ],
  ACOUSTIC: [
    'Bon Iver',
    'Noah Kahan',
    'Phoebe Bridgers',
    'Ed Sheeran acoustic',
    'John Mayer',
    'Vance Joy',
    'Coldplay acoustic',
    'Hozier acoustic',
    'Novo Amor',
    'Gregory Alan Isakov',
    'Ben Howard',
    'Fleetwood Mac',
    'Jack Johnson',
    'The Lumineers',
    'Cigarettes After Sex acoustic',
    'Men I Trust',
    'Clairo',
    'beabadoobee',
    'Adrianne Lenker',
    'Nick Drake'
  ]
}

const ALL_GENRES = Object.keys(GENRE_QUERIES)

function mapToPulseGenre(rawGenre, fallback = 'POP') {
  const g = String(rawGenre || '').toLowerCase()
  if (!g) return fallback
  if (/(electro|house|techno|trance|dubstep|drum|edm|dance|future|synth)/.test(g)) return 'ELECTRONIC'
  if (/(hip|hop|rap|trap|drill|grime)/.test(g)) return 'HIP_HOP'
  if (/(rock|metal|punk|alt|indie|grunge)/.test(g)) return 'ROCK'
  if (/(r&b|soul|romantic|ambient|chill|lo-fi|lofi)/.test(g)) return 'ROMANTIC'
  if (/(acoustic|folk|country|singer|unplugged)/.test(g)) return 'ACOUSTIC'
  if (/(pop)/.test(g)) return 'POP'
  return fallback
}

export class OnlineDiscoveryService {
  constructor() {
    this._seenKeys = new Set()
    this._audiusHost = null
    this._hostResolvedAt = 0
    this._queryCursors = {}
    ALL_GENRES.forEach((g) => {
      this._queryCursors[g] = Math.floor(Math.random() * GENRE_QUERIES[g].length)
    })
  }

  async _fetchJson(url, timeoutMs = 10000) {
    if (window.pulse && typeof window.pulse.fetchJson === 'function') {
      return await window.pulse.fetchJson(url, { timeoutMs })
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
      if (!res.ok) return { ok: false, status: res.status, data: null }
      return { ok: true, status: res.status, data: await res.json() }
    } catch (err) {
      return { ok: false, status: 0, data: null, error: err?.message }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async _getAudiusHost() {
    const now = Date.now()
    if (this._audiusHost && now - this._hostResolvedAt < 10 * 60 * 1000) {
      return this._audiusHost
    }
    const res = await this._fetchJson('https://api.audius.co', 4500)
    if (res.ok && Array.isArray(res.data?.data) && res.data.data.length > 0) {
      const hosts = res.data.data.filter((h) => typeof h === 'string' && h.startsWith('https://'))
      if (hosts.length > 0) {
        this._audiusHost = hosts[Math.floor(Math.random() * Math.min(4, hosts.length))]
        this._hostResolvedAt = now
        return this._audiusHost
      }
    }
    this._audiusHost = 'https://discoveryprovider.audius.co'
    this._hostResolvedAt = now
    return this._audiusHost
  }

  async downloadAudioBuffer(url) {
    if (!url) throw new Error('Missing audio stream URL')
    if (window.pulse && typeof window.pulse.fetchAudioBuffer === 'function') {
      const res = await window.pulse.fetchAudioBuffer(url)
      if (!res.ok || !res.buffer) {
        throw new Error(res.error || `Download failed (${res.status})`)
      }
      return res.buffer
    }
    const resp = await fetch(url)
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    return new Uint8Array(await resp.arrayBuffer())
  }

  _makeTrackKey(title, artist) {
    return `${(title || '').toLowerCase().trim()}::${(artist || '').toLowerCase().trim()}`
  }

  _registerIfFresh(item) {
    if (!item || !item.previewUrl || !item.title) return false
    const key = this._makeTrackKey(item.title, item.artist)
    if (this._seenKeys.has(key)) return false
    this._seenKeys.add(key)
    return true
  }

  /**
   * Concurrently pulls a large full-length crate (default 36 tracks, 75s-390s)
   * weighted by user TasteEngine across all 6 genres.
   */
  async discoverBatch(targetGenre = 'ALL', count = 36, tasteWeights = null) {
    const results = []
    const host = await this._getAudiusHost()
    const tasks = []

    if (targetGenre === 'ALL') {
      tasks.push(this._fetchAudiusTrending(null, 'week', 18, host))
      tasks.push(this._fetchAudiusTrending(null, 'month', 14, host))

      const weightedGenres = [...ALL_GENRES].sort(
        (a, b) => (tasteWeights?.[b] || 1) - (tasteWeights?.[a] || 1)
      )

      for (const g of weightedGenres) {
        const audiusGenres = AUDIUS_GENRES[g] || []
        if (audiusGenres[0]) {
          tasks.push(this._fetchAudiusTrending(audiusGenres[0], 'week', 8, host, g))
        }
        const queries = GENRE_QUERIES[g]
        const passes = Math.max(2, Math.ceil(count / 14))
        for (let pass = 0; pass < passes; pass++) {
          const qIdx = this._queryCursors[g] % queries.length
          this._queryCursors[g]++
          tasks.push(this._searchAudius(queries[qIdx], g, 5, host))
        }
      }
    } else {
      const audiusGenres = AUDIUS_GENRES[targetGenre] || ['Electronic']
      for (const ag of audiusGenres) {
        tasks.push(this._fetchAudiusTrending(ag, 'week', 12, host, targetGenre))
        tasks.push(this._fetchAudiusTrending(ag, 'month', 10, host, targetGenre))
      }
      const queries = GENRE_QUERIES[targetGenre] || GENRE_QUERIES.POP
      const passes = Math.min(queries.length, Math.max(5, Math.ceil(count / 3)))
      for (let p = 0; p < passes; p++) {
        const qIdx = this._queryCursors[targetGenre] % queries.length
        this._queryCursors[targetGenre]++
        tasks.push(this._searchAudius(queries[qIdx], targetGenre, 5, host))
      }
    }

    const settled = await Promise.allSettled(tasks)
    const buckets = settled
      .filter((r) => r.status === 'fulfilled' && Array.isArray(r.value) && r.value.length > 0)
      .map((r) => r.value)

    // Interleave round-robin across buckets so all genres populate immediately
    let round = 0
    while (results.length < count && round < 14) {
      let addedInRound = false
      for (const bucket of buckets) {
        if (round < bucket.length) {
          const item = bucket[round]
          if (this._registerIfFresh(item)) {
            results.push(item)
            addedInRound = true
            if (results.length >= count) break
          }
        }
      }
      if (!addedInRound && round > 6) break
      round++
    }

    // Emergency fallback ONLY if Audius returned zero tracks (strict corporate proxy/firewall)
    if (results.length === 0) {
      const fallbackCharts = await this._fetchItunesTopChart(Math.min(18, count))
      for (const item of fallbackCharts) {
        if (this._registerIfFresh(item)) {
          results.push(item)
          if (results.length >= count) break
        }
      }
    }

    return results
  }

  async searchOnline(query, limit = 12) {
    if (!query || !query.trim()) return []
    const q = query.trim()
    const host = await this._getAudiusHost()

    const fullTracks = await this._searchAudius(q, null, limit, host, 65, 420)
    const combined = []
    const localSeen = new Set()

    for (const item of fullTracks) {
      const k = this._makeTrackKey(item.title, item.artist)
      if (!localSeen.has(k) && item.previewUrl) {
        localSeen.add(k)
        combined.push(item)
      }
    }

    // Only supplement with 30s store previews if fewer than 4 full-length streams match
    if (combined.length < 4) {
      const itunes = await this._searchItunes(q, null, limit - combined.length)
      for (const item of itunes) {
        const k = this._makeTrackKey(item.title, item.artist)
        if (!localSeen.has(k) && item.previewUrl) {
          localSeen.add(k)
          combined.push(item)
        }
      }
    }

    return combined.slice(0, limit)
  }

  _normalizeAudiusTrack(t, fallbackGenre, host) {
    const genreHint = fallbackGenre || mapToPulseGenre(t.genre, 'ELECTRONIC')
    const base = host || 'https://discoveryprovider.audius.co'
    return {
      id: `au-${t.id}`,
      title: t.title,
      artist: t.user?.name || 'Audius Artist',
      album: t.mood || t.genre || 'Full Release',
      fullDuration: t.duration,
      duration: t.duration,
      isFullTrack: true,
      isPreview: false,
      previewUrl: `${base}/v1/tracks/${t.id}/stream?app_name=KINETA`,
      coverUrl: t.artwork?.['480x480'] || t.artwork?.['150x150'] || '',
      genreHint,
      cloudMood: t.mood || '',
      cloudBpm: t.bpm || 0,
      cloudKey: t.musical_key || '',
      cloudTags: t.tags || '',
      playCount: t.play_count || 0,
      source: 'Full Track'
    }
  }

  async _searchAudius(query, genreHint, limit = 5, host = null, minDur = 75, maxDur = 390) {
    const base = host || (await this._getAudiusHost())
    const url = `${base}/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${limit * 2}&app_name=PULSE`
    const res = await this._fetchJson(url)
    if (!res.ok || !Array.isArray(res.data?.data)) return []
    return res.data.data
      .filter(
        (t) =>
          t.id &&
          t.title &&
          !t.is_stream_gated &&
          t.is_streamable !== false &&
          t.duration &&
          t.duration >= minDur &&
          t.duration <= maxDur
      )
      .slice(0, limit)
      .map((t) => this._normalizeAudiusTrack(t, genreHint, base))
  }

  async _fetchAudiusTrending(audiusGenre = null, time = 'week', limit = 12, host = null, fallbackPulseGenre = null) {
    const base = host || (await this._getAudiusHost())
    const genreParam = audiusGenre ? `&genre=${encodeURIComponent(audiusGenre)}` : ''
    const url = `${base}/v1/tracks/trending?time=${time}&limit=${limit * 2}${genreParam}&app_name=PULSE`
    const res = await this._fetchJson(url)
    if (!res.ok || !Array.isArray(res.data?.data)) return []
    return res.data.data
      .filter(
        (t) =>
          t.id &&
          t.title &&
          !t.is_stream_gated &&
          t.is_streamable !== false &&
          t.duration &&
          t.duration >= 75 &&
          t.duration <= 390
      )
      .slice(0, limit)
      .map((t) => this._normalizeAudiusTrack(t, fallbackPulseGenre, base))
  }

  async _fetchItunesTopChart(limit = 18) {
    const rss = await this._fetchJson(`https://itunes.apple.com/us/rss/topsongs/limit=${limit}/json`)
    const entries = rss.ok && Array.isArray(rss.data?.feed?.entry) ? rss.data.feed.entry : []
    if (entries.length === 0) return []

    const ids = entries
      .map((e) => e?.id?.attributes?.['im:id'])
      .filter(Boolean)
      .slice(0, limit)
      .join(',')
    if (!ids) return []

    const lookup = await this._fetchJson(`https://itunes.apple.com/lookup?id=${ids}`)
    if (!lookup.ok || !Array.isArray(lookup.data?.results)) return []

    return lookup.data.results
      .filter((t) => t.previewUrl)
      .map((t) => ({
        id: `it-${t.trackId}`,
        title: t.trackName,
        artist: t.artistName,
        album: t.collectionName || '',
        fullDuration: 30,
        duration: 30,
        isFullTrack: false,
        isPreview: true,
        previewUrl: t.previewUrl,
        coverUrl: (t.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        genreHint: mapToPulseGenre(t.primaryGenreName, 'POP'),
        source: '30s Preview'
      }))
  }

  async _searchItunes(query, genreHint, limit = 6) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=${limit}`
    const res = await this._fetchJson(url)
    if (!res.ok || !Array.isArray(res.data?.results)) return []
    return res.data.results
      .filter((t) => t.previewUrl)
      .map((t) => ({
        id: `it-${t.trackId}`,
        title: t.trackName,
        artist: t.artistName,
        album: t.collectionName || '',
        fullDuration: 30,
        duration: 30,
        isFullTrack: false,
        isPreview: true,
        previewUrl: t.previewUrl,
        coverUrl: (t.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        genreHint: genreHint || mapToPulseGenre(t.primaryGenreName, 'POP'),
        source: '30s Preview'
      }))
  }

  /**
   * Full-length 92-second multi-section offline showcase pack (2 verses, 2 buildups, 2 drops)
   * used when running offline or in headless verification.
   */
  generateOfflineShowcasePack() {
    const specs = [
      {
        title: 'Neon Horizon',
        artist: 'PULSE Electronic',
        genre: 'ELECTRONIC',
        lrc: `[00:10.50] Lights rise high into the midnight sky\n[00:14.20] Feel the pulse inside the stereo\n[00:18.00] Every shadow turning into gold\n[00:22.00] Hold your breath before we lose control!\n[00:55.00] Floating slowly through the aftermath\n[00:59.20] Every heartbeat shining in the dark\n[01:03.50] One more wave is building in the hall\n[01:07.20] Here we go again before the fall!`
      },
      {
        title: 'Midnight 808',
        artist: 'PULSE Bass Lab',
        genre: 'HIP_HOP',
        lrc: `[00:10.50] Heavy bass vibrating through the floor\n[00:14.20] City skyline fading into gold\n[00:18.00] Moving steady while the night unfolds\n[00:22.00] Wait for thunder rolling on the beat!\n[00:55.00] Slowing down inside the neon haze\n[00:59.20] Crown still burning brighter than the flame\n[01:03.50] Hear the crowd awakening again\n[01:07.20] Dropping deeper when we hit the end!`
      },
      {
        title: 'Starlight Rush',
        artist: 'PULSE Mainstage',
        genre: 'POP',
        lrc: `[00:10.50] Dancing underneath electric skies\n[00:14.20] Every color coming back alive\n[00:18.00] Caught inside the middle of the glow\n[00:22.00] Ready now for takeoff let it go!\n[00:55.00] Catch the echo ringing in the air\n[00:59.20] Shining everywhere we disappear\n[01:03.50] Hands are reaching for a second spark\n[01:07.20] Lighting up the stadium from dark!`
      },
      {
        title: 'Crimson Voltage',
        artist: 'PULSE Arena',
        genre: 'ROCK',
        lrc: `[00:10.50] Sparks ignite across the iron stage\n[00:14.20] Turn the amplifiers up tonight\n[00:18.00] Nothing standing left inside the way\n[00:22.00] Break the silence open with the light!\n[00:55.00] Ashes drifting through the spotlight beam\n[00:59.20] Echoes never fading from the dream\n[01:03.50] Rising louder for the final roar\n[01:07.20] Tear the roof right off the arena floor!`
      },
      {
        title: 'Velvet Echoes',
        artist: 'PULSE Ambient',
        genre: 'ROMANTIC',
        lrc: `[00:10.50] Softly drifting through the silver haze\n[00:14.20] Golden reflections burning in your eyes\n[00:18.00] Quietly the distance fades away\n[00:22.00] Closer as the gentle rhythm climbs\n[00:55.00] Stay right here inside the fading light\n[00:59.20] Holding onto midnight holding tight\n[01:03.50] Breathing slow before the final wave\n[01:07.20] Forever glowing soft across the stage`
      },
      {
        title: 'Golden Pines',
        artist: 'PULSE Acoustic',
        genre: 'ACOUSTIC',
        lrc: `[00:10.50] Warm strings ringing cleanly through the hall\n[00:14.20] Morning light unfolding on the wall\n[00:18.00] Singing softly through the open air\n[00:22.00] Breathe it in and let the spirit flare\n[00:55.00] Quiet melodies forever stay\n[00:59.20] Carrying the winter night away\n[01:03.50] One last chorus rising to the ceiling\n[01:07.20] Every chord awake with golden feeling`
      }
    ]

    return specs.map((s, idx) => ({
      id: `offline-showcase-${s.genre.toLowerCase()}-${idx}`,
      title: s.title,
      artist: s.artist,
      album: 'PULSE Studio Showcase',
      fullDuration: 92,
      duration: 92,
      isFullTrack: true,
      isPreview: false,
      coverUrl: '',
      genreHint: s.genre,
      source: 'Full Showcase',
      audioSource: this.generateOfflineDemoTrack(s.genre),
      presetLrc: s.lrc
    }))
  }

  generateOfflineDemoTrack(genre = 'ELECTRONIC') {
    const sampleRate = 44100
    const duration = 92
    const numSamples = sampleRate * duration
    const pcm = new Float32Array(numSamples)
    const bpm = genre === 'ROMANTIC' ? 86 : genre === 'HIP_HOP' ? 98 : genre === 'ACOUSTIC' ? 104 : 128
    const beatDur = 60 / bpm

    // Seed pseudo-random noise deterministically so builds remain reproducible
    let rng = 1337
    const nextNoise = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0
      return (rng / 0xffffffff) * 2 - 1
    }

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate
      const beatPos = (t % beatDur) / beatDur
      let sample = 0

      if (t < 10) {
        // Intro fade in (0-10s)
        const env = Math.min(1, t / 8)
        sample = Math.sin(2 * Math.PI * 110 * t) * 0.16 * env
      } else if (t < 26) {
        // Verse 1 with vocal-range harmonic formant (10-26s)
        const kickEnv = Math.exp(-beatPos * 12)
        const groove = Math.sin(2 * Math.PI * 55 * beatPos * beatDur) * kickEnv * 0.32
        const vocalMod = 0.5 + 0.5 * Math.sin(2 * Math.PI * 1.4 * t)
        const vocalTone =
          (Math.sin(2 * Math.PI * 1150 * t) + 0.5 * Math.sin(2 * Math.PI * 1720 * t)) * 0.14 * vocalMod
        sample = groove + vocalTone
      } else if (t < 35) {
        // Buildup 1 (26-35s)
        const rollRate = beatDur / (t > 31 ? 4 : 2)
        const rollEnv = Math.exp(-((t % rollRate) * 24))
        const riseFreq = 200 + (t - 26) * 85
        sample = Math.sin(2 * Math.PI * riseFreq * t) * 0.24 + nextNoise() * 0.24 * rollEnv
      } else if (t < 36.5) {
        // PreDrop silence gap (35-36.5s)
        sample = Math.sin(2 * Math.PI * 65 * t) * 0.04
      } else if (t < 54) {
        // Drop 1 climax (36.5-54s)
        const kickEnv = Math.exp(-beatPos * 14)
        const kickFreq = 44 + 115 * Math.exp(-beatPos * 28)
        const kick = Math.sin(2 * Math.PI * kickFreq * beatPos * beatDur) * kickEnv * 0.72
        const chord =
          (Math.sin(2 * Math.PI * 220 * t) +
            Math.sin(2 * Math.PI * 277.18 * t) +
            Math.sin(2 * Math.PI * 329.63 * t)) *
          0.18
        sample = kick + chord
      } else if (t < 70) {
        // Breakdown / Verse 2 with vocal-mid melody (54-70s)
        const vocalMod = 0.5 + 0.5 * Math.sin(2 * Math.PI * 1.2 * t)
        const pad = (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 330 * t)) * 0.14
        const vocalTone =
          (Math.sin(2 * Math.PI * 1240 * t) + 0.5 * Math.sin(2 * Math.PI * 1860 * t)) * 0.16 * vocalMod
        sample = pad + vocalTone
      } else if (t < 84) {
        // Peak Drop 2 (70-84s)
        const kickEnv = Math.exp(-beatPos * 15)
        const kickFreq = 42 + 125 * Math.exp(-beatPos * 30)
        const kick = Math.sin(2 * Math.PI * kickFreq * beatPos * beatDur) * kickEnv * 0.78
        const chord =
          (Math.sin(2 * Math.PI * 246.94 * t) +
            Math.sin(2 * Math.PI * 311.13 * t) +
            Math.sin(2 * Math.PI * 369.99 * t)) *
          0.2
        sample = kick + chord
      } else {
        // Outro fade (84-92s)
        const fade = Math.max(0, 1 - (t - 84) / 8)
        sample = (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 330 * t)) * 0.18 * fade
      }

      pcm[i] = Math.max(-0.95, Math.min(0.95, sample))
    }

    return this._encodeWav(pcm, sampleRate)
  }

  _encodeWav(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2)
    const view = new DataView(buffer)
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
    }

    writeStr(0, 'RIFF')
    view.setUint32(4, 36 + samples.length * 2, true)
    writeStr(8, 'WAVE')
    writeStr(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    writeStr(36, 'data')
    view.setUint32(40, samples.length * 2, true)

    let offset = 44
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]))
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      offset += 2
    }
    return new Uint8Array(buffer)
  }
}
