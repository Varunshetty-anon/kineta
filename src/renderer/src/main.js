import { AudioEngine } from './audio/engine.js'
import { Library } from './core/library.js'
import { App } from './ui/app.js'
import { Taste } from './core/taste.js'
import { Feeder } from './core/feeder.js'
import { genome } from './show/genome.js'
import { Cloud } from './core/cloud.js'
import { bus } from './core/bus.js'
import { groq } from './ai/groq.js'
import { memory } from './ai/memory.js'
import { tagger } from './ai/tagger.js'
import { evolveDaily } from './ai/evolve.js'
import { startSpotifyWatcher, getSpotifyPkceStatus, refreshSpotifyPkce } from './sources/spotify.js'

// platform class: macOS gets traffic-light spacing, Windows the caption-button overlay (see app.css)
document.documentElement.classList.add(`platform-${window.kineta?.platform || 'web'}`)

const engine = new AudioEngine()
const lib = new Library(engine)
const taste = new Taste()
lib.taste = taste
const app = new App(engine, lib, taste)
const feeder = new Feeder(lib, taste)
const cloud = new Cloud({
  lib,
  taste,
  genome,
  getPrefs: () => ({ automix: !!app.automixOn }),
  applyPrefs: (p) => {
    if (p?.automix != null) app.setAutomix?.(!!p.automix)
  }
})
feeder.cloud = cloud
app.cloud = cloud
lib.cloud = cloud
app.feeder = feeder

window.__kineta = { engine, lib, app, taste, feeder, cloud, genome, groq, memory, tagger }

async function boot() {
  await taste.load()
  await genome.load()
  await memory.load()
  await groq.load()
  await lib.init()
  await app.init()
  app.onAiStatus({ status: groq.status, error: groq.error, models: groq.cfg?.models })
  bus.on('ai:status', ({ status }) => {
    if (status === 'ready') {
      tagger.schedule(lib)
      evolveDaily(genome)
    }
  })
  bus.on('library:idle', () => tagger.schedule(lib))
  bus.on('ai:queries', (qs) => taste.addAiQueries(qs))
  if (groq.ready) {
    tagger.schedule(lib)
    evolveDaily(genome)
  }
  // one account = cloud sync + AI engine; signed out -> the onboarding window (email + password, then Spotify)
  bus.on('cloud:status', ({ status }) => {
    if (status === 'ready') {
      groq.useCloud(cloud).catch(() => {})
      // keep ahead of the listener: Spotify taste sync + designed shows for their favourites, in the background
      if (!app.factory) {
        import('./core/showFactory.js').then(({ ShowFactory }) => {
          app.factory = new ShowFactory(app)
          setTimeout(() => app.factory.start().catch(() => {}), 8000)
        })
      }
      import('./ui/account.js').then((m) => setTimeout(() => m.promptSpotifyUpgrade(app), 2500)).catch(() => {})
    }
    if (status === 'signed-out') app.showOnboarding?.()
  })
  cloud.init().catch((e) => console.warn('[boot] cloud', e))
  // confirmation / magic links open the app: sign in from the link, then continue onboarding with Spotify
  window.kineta?.onDeepLink?.(async (url) => {
    if (!/^kineta:\/\/auth/.test(url)) return
    const res = await cloud.handleAuthLink(url)
    document.querySelector('.onboard')?.remove()
    if (res.ok) {
      app.toast('Signed in')
      app.showOnboarding?.('spotify')
    } else app.toast(res.error || 'That sign-in link did not work')
  })
  startSpotifyWatcher({ lib, taste, getMode: () => app.mode })
  getSpotifyPkceStatus()
    .then((st) => {
      if (st?.connected) return refreshSpotifyPkce({ lib, taste })
      return null
    })
    .catch(() => {})
  // first gesture unlocks audio output
  window.addEventListener('pointerdown', () => engine.resume(), { once: true })
  // background: your music folder, then today's fresh crate; shows build themselves
  lib
    .scanDefaults()
    .catch((e) => console.warn('[boot] scan failed', e))
    .finally(() => {
      lib.refreshDiscovery().catch((e) => console.warn('[boot] discovery failed', e))
      feeder.start()
      const pending = lib.all().filter((t) => t.state !== 'ready')
      pending.filter((t) => t.source === 'local').forEach((t) => lib.enqueue(t))
      // only pre-build a daily handful of online tracks (bandwidth + disk friendly)
      pending.filter((t) => t.source === 'audius').sort((a, b) => (b.freshDay || '').localeCompare(a.freshDay || '') || (b.plays || 0) - (a.plays || 0)).slice(0, 14).forEach((t) => lib.enqueue(t))
    })
}

boot()
