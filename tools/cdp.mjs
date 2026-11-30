// tiny CDP client: node cdp.mjs eval "<js>" | shot out.png | logs
import fs from 'fs'
const [, , cmd, arg, arg2] = process.argv
const list = await (await fetch('http://127.0.0.1:9222/json')).json()
const page = list.find((p) => p.type === 'page' && !p.url.startsWith('devtools'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
const logs = []
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) }
  if (d.method === 'Runtime.consoleAPICalled') logs.push(d.params.type + ': ' + d.params.args.map((a) => a.value ?? a.description ?? '').join(' '))
  if (d.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text))
}
await new Promise((r) => (ws.onopen = r))
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
if (cmd === 'eval' || cmd === 'evalfile') {
  // evalfile: run a JS file (avoids shell quoting hell for longer test scripts)
  const expression = cmd === 'evalfile' ? fs.readFileSync(arg, 'utf8') : arg
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
  console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails ?? r.result, null, 1))
} else if (cmd === 'shot') {
  const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: Number(arg2 || 80) })
  fs.writeFileSync(arg, Buffer.from(r.result.data, 'base64'))
  console.log('saved', arg)
} else if (cmd === 'logs') {
  await send('Runtime.enable')
  await new Promise((r) => setTimeout(r, Number(arg || 3000)))
  console.log(logs.join('\n'))
}
ws.close()
