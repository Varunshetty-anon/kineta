// Account UI: one account = cloud sync (all devices, Windows + Mac) + the AI engine. Users only ever enter
// email + password. Right after signing in, a one-click "Connect Spotify" step learns their taste and brings in
// their Liked Songs, top tracks and "because you like" picks.
import { icon, logo } from './icons.js'
import { escapeHtml } from '../core/util.js'
import { connectSpotifyPkce, getSpotifyPkceStatus, disconnectSpotifyPkce, getSpotifyLibrary, playOnSpotify, spotifyReady, refreshSpotifyPkce } from '../sources/spotify.js'
import { groq } from '../ai/groq.js'
import { runSetup } from './setup.js'

const $ = (s, r = document) => r.querySelector(s)

// ---------------------------------------------------------------- first-run / signed-out window
// Spotify connected before in-app playback existed: ask once, one click, to grant the new permission
export async function promptSpotifyUpgrade(app) {
  const { needsReconnect } = await import('../sources/spotify.js')
  if (!(await needsReconnect()) || document.querySelector('.sp-upgrade')) return
  const el = document.createElement('div')
  el.className = 'cloud-panel sp-upgrade'
  el.innerHTML = `
    <div class="cp-head">${icon('music', 18)}<span>Play Spotify inside Kineta</span><button class="icon-btn sm cp-x">${icon('close', 14)}</button></div>
    <p class="cp-note">Reconnect Spotify once so your songs play right here, perfectly in sync with the show.</p>
    <div class="cp-actions"><button class="pill-btn sp-up-go">Reconnect Spotify</button></div>`
  document.body.appendChild(el)
  el.querySelector('.cp-x').onclick = () => el.remove()
  el.querySelector('.sp-up-go').onclick = async () => {
    el.querySelector('.cp-note').textContent = 'Approve Kineta in the Spotify window…'
    const res = await connectSpotifyPkce(null, { lib: app.lib, taste: app.taste })
    el.remove()
    app.toast(res?.ok ? 'Spotify reconnected · songs now play in Kineta' : res?.error || 'Spotify did not reconnect')
  }
}

export function showOnboarding(app, step = 'signin') {
  if (document.querySelector('.onboard')) return
  const el = document.createElement('div')
  el.className = 'onboard'
  document.body.appendChild(el)
  const close = () => {
    el.classList.add('out')
    setTimeout(() => el.remove(), 260)
  }

  const renderSignIn = () => {
    el.innerHTML = `
      <div class="ob-card">
        <div class="ob-logo">${logo(44)}</div>
        <h1>Welcome</h1>
        <p class="ob-sub">One account keeps your music, taste and shows on every device.</p>
        <form class="ob-form" autocomplete="on">
          <input id="ob-email" type="email" placeholder="Email" autocomplete="email" required />
          <input id="ob-pass" type="password" placeholder="Password" autocomplete="current-password" minlength="6" required />
          <button class="pill-btn ob-go" type="submit">Continue</button>
          <div class="ob-msg"></div>
        </form>
        <p class="ob-fine">New here? The same button creates your account.</p>
        <button class="link ob-later">Use without an account</button>
      </div>`
    const form = $('.ob-form', el)
    const msg = $('.ob-msg', el)
    $('#ob-email', el).value = app.cloud?.cfg?.email || ''
    setTimeout(() => $('#ob-email', el).focus(), 50)
    form.onsubmit = async (e) => {
      e.preventDefault()
      const email = $('#ob-email', el).value.trim()
      const pass = $('#ob-pass', el).value
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return (msg.textContent = 'Enter a valid email')
      if (pass.length < 6) return (msg.textContent = 'Use at least 6 characters')
      const btn = $('.ob-go', el)
      btn.disabled = true
      msg.textContent = 'Signing in…'
      const res = await app.cloud.signInEmail(email, pass)
      btn.disabled = false
      if (!res.ok) return (msg.textContent = res.error || 'Could not sign in')
      renderSpotify()
    }
    $('.ob-later', el).onclick = close
  }

  const renderSpotify = () => {
    const can = spotifyReady()
    el.innerHTML = `
      <div class="ob-card">
        <div class="ob-sp">${icon('music', 30)}</div>
        <h1>Bring your Spotify</h1>
        <p class="ob-sub">Kineta learns what you love from your Spotify: top tracks, Liked Songs and favourite artists, then builds your shows, DJ sets and picks around it.</p>
        <button class="pill-btn ob-go ob-sp-go" ${can ? '' : 'disabled'}>${icon('spark', 15)}<span>Connect Spotify</span></button>
        <div class="ob-msg">${can ? '' : 'Spotify connection is not set up in this build yet.'}</div>
        <button class="link ob-later">Skip for now</button>
      </div>`
    $('.ob-later', el).onclick = () => {
      close()
      runSetup(app, null)
    }
    $('.ob-sp-go', el).onclick = async () => {
      const msg = $('.ob-msg', el)
      const btn = $('.ob-sp-go', el)
      btn.disabled = true
      msg.textContent = 'Approve Kineta in the Spotify window…'
      const res = await connectSpotifyPkce(null, { lib: app.lib, taste: app.taste })
      if (!res?.ok) {
        btn.disabled = false
        msg.textContent = res?.error || 'Spotify did not connect'
        return
      }
      app.spPkce = await getSpotifyPkceStatus()
      app.spLib = await getSpotifyLibrary()
      close()
      runSetup(app, res)
    }
  }

  if (step === 'spotify') renderSpotify()
  else renderSignIn()
}

export function refreshAccountUpdate(app) {
  const box = document.querySelector('.account-panel .acc-update')
  if (!box) return
  const u = app.updateState || { state: 'idle', currentVersion: '1.0.0', progress: 0 }
  const cur = u.currentVersion ? `v${u.currentVersion}` : 'Desktop'
  let sub = 'Automatic updates enabled'
  let action = `<button class="pill-btn ghost sm acc-up-check">${icon('refresh', 13)}<span>Check for updates</span></button>`
  let bar = ''

  if (u.state === 'checking') {
    sub = 'Checking for updates…'
    action = ''
  } else if (u.state === 'downloading' || u.state === 'verifying') {
    const pct = Math.max(0, Math.min(100, Number(u.progress) || 0))
    sub =
      u.state === 'verifying'
        ? `Verifying v${u.version || ''}…`
        : `Downloading v${u.version || ''} · ${pct}%`
    action = ''
    bar = `<div class="acc-up-bar"><i style="transform:scaleX(${(pct / 100).toFixed(3)})"></i></div>`
  } else if (u.state === 'ready') {
    sub = `Update v${u.version} verified and ready`
    action = `<button class="pill-btn sm acc-up-install">${icon('download', 13)}<span>Install v${escapeHtml(u.version)} &amp; restart</span></button>`
  } else if (u.state === 'installing') {
    sub = `Installing v${u.version || ''} · restarting…`
    action = ''
  } else if (u.state === 'up-to-date') {
    sub = 'Up to date'
  } else if (u.state === 'error') {
    sub = u.error || 'Update check failed'
    action = `<button class="pill-btn ghost sm acc-up-check">${icon('refresh', 13)}<span>Retry</span></button>`
  }

  box.innerHTML = `
    <div class="acc-up-top">
      <div class="acc-up-meta"><b>Kineta ${escapeHtml(cur)}</b><em>${escapeHtml(sub)}</em></div>
      ${action}
    </div>
    ${bar}`

  box.querySelector('.acc-up-check')?.addEventListener('click', () => app.checkAppUpdate?.())
  box.querySelector('.acc-up-install')?.addEventListener('click', () => app.installAppUpdate?.())
}

// ---------------------------------------------------------------- account panel (sidebar)
export async function openAccount(app) {
  document.querySelector('.cloud-panel')?.remove()
  const c = app.cloud
  const signedIn = !!c?.ready
  const sp = await getSpotifyPkceStatus().catch(() => ({ connected: false }))
  const p = document.createElement('div')
  p.className = 'cloud-panel account-panel'
  const ai = groq.ready ? 'On' : groq.status === 'connecting' ? 'Starting' : signedIn ? groq.error || 'Off' : 'Sign in to enable'
  p.innerHTML = `
    <div class="cp-head">${icon('cloud', 18)}<span>Account</span><button class="icon-btn sm cp-x">${icon('close', 14)}</button></div>
    ${signedIn
      ? `<div class="acc-row"><b>${escapeHtml(c.session?.user?.email || 'Signed in')}</b><em>Synced on all your devices</em></div>`
      : `<div class="acc-row"><b>Not signed in</b><em>${escapeHtml(c?.error || 'Sign in to sync across devices and enable the AI engine')}</em></div>`}
    <div class="acc-grid">
      <span><i class="${signedIn ? 'ok' : ''}"></i>Cloud sync</span>
      <span><i class="${groq.ready ? 'ok' : ''}"></i>AI engine · ${escapeHtml(ai)}</span>
      <span><i class="${sp.connected ? 'ok' : ''}"></i>Spotify${sp.connected ? ` · ${sp.lastCount || 0} songs learned` : ''}</span>
    </div>
    <div class="acc-update"></div>
    <div class="cp-actions">
      ${signedIn ? '<button class="pill-btn ghost acc-sync">Sync now</button>' : '<button class="pill-btn acc-signin">Sign in</button>'}
      ${sp.connected ? '<button class="pill-btn ghost acc-sp-sync">Refresh Spotify</button><button class="pill-btn ghost acc-sp-off">Disconnect Spotify</button>' : `<button class="pill-btn ${signedIn ? '' : 'ghost'} acc-sp" ${spotifyReady() ? '' : 'disabled'}>Connect Spotify</button>`}
      ${signedIn ? '<button class="pill-btn ghost acc-out">Sign out</button>' : ''}
    </div>`
  document.body.appendChild(p)
  refreshAccountUpdate(app)
  const done = () => p.remove()
  $('.cp-x', p).onclick = done
  $('.acc-signin', p)?.addEventListener('click', () => {
    done()
    showOnboarding(app)
  })
  $('.acc-sync', p)?.addEventListener('click', async () => {
    c.markDirty('profile')
    for (const t of app.lib.all()) c.dirty.add(`track:${t.id}`)
    await c.push()
    await c.pull()
    app.toast('Synced')
  })
  $('.acc-sp', p)?.addEventListener('click', () => {
    done()
    showOnboarding(app, 'spotify')
  })
  $('.acc-sp-sync', p)?.addEventListener('click', async () => {
    const r = await refreshSpotifyPkce({ lib: app.lib, taste: app.taste })
    app.spLib = await getSpotifyLibrary()
    app.toast(r?.ok ? 'Spotify refreshed' : r?.error || 'Spotify refresh failed')
    app.render?.()
  })
  $('.acc-sp-off', p)?.addEventListener('click', async () => {
    await disconnectSpotifyPkce()
    app.spLib = null
    app.spPkce = await getSpotifyPkceStatus()
    done()
    app.render?.()
  })
  $('.acc-out', p)?.addEventListener('click', async () => {
    await c.signOut()
    done()
  })
}

// ---------------------------------------------------------------- "From your Spotify" shelves on Home
export function spotifyShelves(app) {
  const L = app.spLib
  if (!L || (!L.liked?.length && !L.top?.length)) return ''
  const card = (t) => `<div class="card sp-card" data-sp="${escapeHtml(t.sid)}">
      <div class="card-art">${t.cover ? `<img loading="lazy" src="${escapeHtml(t.cover)}" alt="">` : `<div class="art-fallback">${icon('music', 28)}</div>`}
        <button class="card-play" data-sp-play="${escapeHtml(t.sid)}" title="Play with the show">${icon('play', 18)}</button>
        ${app.spReady?.has(t.sid) ? `<span class="badge sp-ready" title="Show ready">${icon('spark', 12)}</span>` : ''}
      </div>
      <div class="card-title">${escapeHtml(t.title)}</div>
      <div class="card-sub">${escapeHtml(t.because ? `Because you like ${t.because}` : t.artist)}</div>
    </div>`
  const shelf = (title, list) =>
    list?.length ? `<section class="shelf"><div class="shelf-head"><h2>${escapeHtml(title)}</h2></div><div class="shelf-row">${list.slice(0, 24).map(card).join('')}</div></section>` : ''
  return shelf('Your top on Spotify', L.top) + shelf('Liked on Spotify', L.liked) + shelf('Picked for you', L.related)
}

// a Spotify-only song: play it inside Kineta when DRM permits, otherwise in the user's Spotify app, and open the designed show
export async function playSpotifyTrack(app, sid, customQueue = null) {
  const L = app.spLib || {}
  const shelves = [L.top || [], L.liked || [], L.related || []]
  const list = customQueue || shelves.find((s) => s.some((x) => x.sid === sid)) || shelves.flat()
  const t = list.find((x) => x.sid === sid)
  if (!t) return
  const seq = (app._spPlaySeq = (app._spPlaySeq || 0) + 1)
  clearTimeout(app._spStartTimer)
  app.spQueue = list
  app.spQi = list.findIndex((x) => x.sid === sid)
  if (app.mode === 'dj') app.stopDJ()
  app.automix?.cancelTransition()
  app.engine.decks.forEach((d) => d.stop())

  // 1st choice: play INSIDE Kineta (verified Widevine audio). Instant fallback: remote-control the user's Spotify app.
  const { playInKineta } = await import('../sources/spotifyPlayer.js')
  const inApp = await playInKineta(t.uri).catch(() => ({ ok: false }))
  if (seq !== app._spPlaySeq) return
  if (inApp.ok) {
    app.toast(`Playing in Kineta · ${t.title}`)
    if (app.mode === 'live') app._seedLiveTrack?.(t)
    else app.startLive?.({ spSeed: t })
    return
  }
  const res = await playOnSpotify(t)
  if (seq !== app._spPlaySeq) return
  app.toast(
    res.mode === 'remote'
      ? `Playing in Spotify · ${t.title}`
      : res.premium === false
        ? 'Spotify Free: press play in Spotify, Kineta follows with the show'
        : 'Opened in Spotify · press play there'
  )
  if (app.mode === 'live') app._seedLiveTrack?.(t)
  else {
    app._spStartTimer = setTimeout(() => {
      if (seq === app._spPlaySeq) app.startLive?.({ spSeed: t })
    }, res.mode === 'remote' ? 450 : 1200)
  }
}
