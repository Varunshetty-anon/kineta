// Generates release.json (with SHA-512 checksums, byte sizes, and GitHub Release URLs)
// consumed by Kineta's in-app auto-updater (src/main/updater.js) and tools/install-mac.sh.
// Usage: node tools/make-release-manifest.mjs <assetsDir> <version> <owner/repo> [--allow-partial]
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

const [, , dirArg, rawVer, repoArg, flag] = process.argv
if (!dirArg || !rawVer || !repoArg) {
  console.error(
    'usage: node tools/make-release-manifest.mjs <assetsDir> <version> <owner/repo> [--allow-partial]'
  )
  process.exit(2)
}

const allowPartial = flag === '--allow-partial'
const version = String(rawVer).replace(/^v/i, '').trim()
const tag = `v${version}`
const dir = path.resolve(dirArg)
const baseDownload = `https://github.com/${repoArg}/releases/download/${tag}`
const releaseUrl = `https://github.com/${repoArg}/releases/tag/${tag}`

function sha512Hex(filePath) {
  const h = crypto.createHash('sha512')
  h.update(fs.readFileSync(filePath))
  return h.digest('hex')
}

const files = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile())

function entryFor(predicate) {
  const name = files.find(predicate)
  if (!name) return null
  const full = path.join(dir, name)
  const stat = fs.statSync(full)
  return {
    file: name,
    url: `${baseDownload}/${encodeURIComponent(name)}`,
    sha512: sha512Hex(full),
    size: stat.size
  }
}

const platforms = {}
const installers = {}

const winExe = entryFor((f) => /^Kineta-Setup-.*\.exe$/i.test(f))
if (winExe) platforms['win32-x64'] = winExe

const macArmZip = entryFor((f) => /^Kineta-.*-arm64-mac\.zip$/i.test(f))
if (macArmZip) platforms['darwin-arm64'] = macArmZip

const macX64Zip = entryFor((f) => /^Kineta-.*-x64-mac\.zip$/i.test(f))
if (macX64Zip) platforms['darwin-x64'] = macX64Zip

const linuxAppImage = entryFor((f) => /\.AppImage$/i.test(f))
if (linuxAppImage) platforms['linux-x64'] = linuxAppImage

const macArmDmg = entryFor((f) => /^Kineta-.*-arm64\.dmg$/i.test(f))
if (macArmDmg) installers['darwin-arm64-dmg'] = macArmDmg

const macX64Dmg = entryFor((f) => /^Kineta-.*-x64\.dmg$/i.test(f))
if (macX64Dmg) installers['darwin-x64-dmg'] = macX64Dmg

const required = ['win32-x64', 'darwin-arm64', 'darwin-x64']
const missing = required.filter((k) => !platforms[k])
if (missing.length && !allowPartial) {
  console.error(`Missing required release targets: ${missing.join(', ')} (found: ${files.join(', ')})`)
  process.exit(1)
}

const manifest = {
  name: 'Kineta',
  version,
  tag,
  publishedAt: new Date().toISOString(),
  releaseUrl,
  platforms,
  installers
}

const outPath = path.join(dir, 'release.json')
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log(`Wrote ${outPath} for ${tag} (${Object.keys(platforms).join(', ')})`)
