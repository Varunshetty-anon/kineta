// electron-builder afterPack hook: castLabs VMP signature.
// Spotify's licence server only issues DRM keys to apps carrying a castLabs production VMP signature, so this is
// what makes Spotify audio play INSIDE Kineta (Windows + macOS). Runs before code signing, as castLabs requires.
// Needs an EVS account on the build machine (`python -m castlabs_evs.account signup`, or `reauth` with the
// EVS_ACCOUNT_NAME / EVS_PASSWD secrets in CI). Without it the build still works: Spotify then plays through the
// user's own Spotify app and Kineta follows with the show.
const { execSync } = require('child_process')

// castLabs: macOS = VMP-sign BEFORE code signing (afterPack); Windows = AFTER code signing (afterSign), because the
// packager rewrites the .exe (icon, version info, Authenticode) and that would invalidate an earlier VMP signature.
exports.default = async function vmpSign(context) {
  if (process.env.KINETA_SKIP_VMP === '1') return
  const hook = process.env.__KINETA_HOOK || 'afterPack'
  const plat = context.electronPlatformName
  if ((plat === 'win32' && hook !== 'afterSign') || (plat === 'darwin' && hook !== 'afterPack')) return
  const dir = context.appOutDir
  const py = plat === 'win32' ? ['python', 'python3'] : ['python3', 'python']
  let lastErr = null
  for (const bin of py) {
    try {
      execSync(`${bin} -m castlabs_evs.vmp sign-pkg "${dir}"`, { stdio: 'inherit' })
      console.log('[vmp] signed', dir)
      return
    } catch (err) {
      lastErr = err
    }
  }
  console.warn('[vmp] not signed (in-app Spotify audio will fall back to the Spotify app):', lastErr?.message)
}

exports.afterPack = (ctx) => {
  process.env.__KINETA_HOOK = 'afterPack'
  return exports.default(ctx)
}
exports.afterSign = (ctx) => {
  process.env.__KINETA_HOOK = 'afterSign'
  return exports.default(ctx)
}
