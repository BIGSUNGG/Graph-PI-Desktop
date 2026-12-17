// E2E 용 가짜 런처: 실제 런처 대신 launch.json 을 읽고 가짜 pi 처럼 TTY 로 살아 있으며
// 입력 줄을 세션 JSONL 에 남기고 터미널에 메아리친다.
const fs = require('node:fs')
const path = require('node:path')

const argv = process.argv.slice(2)
const flag = (name) => {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : null
}
const configPath = flag('--config')
if (configPath === null) process.exit(2)
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
const now = () => new Date().toISOString()
const isoStamp = () => now().replace(/[:.]/g, '-')
const cwd = config.cwd ?? process.cwd()

// 자동 이어하기 e2e 는 실제 런처와 가짜 모델 서버로 이어하기를 검증한다.
if (typeof config.model === 'string' && config.model.startsWith('fake/')) {
  const result = require('node:child_process').spawnSync(
    process.execPath,
    [path.join(__dirname, '..', 'packages', 'launcher', 'src', 'main.mjs'), '--config', configPath],
    { stdio: 'inherit', env: process.env },
  )
  process.exit(result.status ?? 0)
}

const log = process.env.GP_FAKE_PI_LOG
const record = (args) => {
  if (log) fs.appendFileSync(log, `${JSON.stringify({ argv: args, cwd, pid: process.pid })}\n`)
}

const firstText = config.firstPromptPath ? fs.readFileSync(config.firstPromptPath, 'utf8').trim() : ''
const initial = typeof config.resume?.message === 'string' ? config.resume.message : ''
const args = []
if (config.firstPromptPath) args.push(`@${config.firstPromptPath}`)
args.push('--session-id', config.sessionId)
if (config.sessionFile) args.push('--session', config.sessionFile)
args.push(`@${configPath}`)
if (typeof config.model === 'string') args.push('--model', config.model)
if (initial !== '') args.push('--message', initial)
record(args)

function findSessionFile(dir, id) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const found = findSessionFile(full, id)
      if (found !== null) return found
    } else if (entry.name.endsWith(`_${id}.jsonl`)) {
      return full
    }
  }
  return null
}

function sessionFile() {
  if (typeof config.sessionFile === 'string' && config.sessionFile !== '') return config.sessionFile
  const root = process.env.PI_SESSIONS_DIR ?? process.env.PI_CODING_AGENT_SESSION_DIR
  if (root === undefined || root === '') return null
  fs.mkdirSync(root, { recursive: true })
  const existing = findSessionFile(root, config.sessionId)
  if (existing !== null) return existing
  return path.join(root, `${isoStamp()}_${config.sessionId}.jsonl`)
}
const file = sessionFile()
const append = (entry) => {
  if (file !== null) fs.appendFileSync(file, `${JSON.stringify(entry)}\n`)
}

if (file !== null && !fs.existsSync(file)) {
  append({ type: 'session', version: 3, id: config.sessionId, cwd, timestamp: now() })
}
if (firstText !== '') append({ type: 'message', message: { role: 'user', at: now(), content: firstText } })

process.stdout.write('\r\n──────── fake pi ────────\r\n')
process.stdout.write('FAKE_PI_READY\r\n')
if (initial !== '') process.stdout.write(`FAKE_PI_RECV:${initial}\r\n`)

process.stdin.setEncoding('utf8')
let buf = ''
process.stdin.on('data', (chunk) => {
  buf += chunk
  for (;;) {
    const nl = buf.indexOf('\n')
    if (nl < 0) break
    const line = buf.slice(0, nl).replace(/\r$/, '')
    buf = buf.slice(nl + 1)
    if (line.trim() === '') continue
    record(['--message', line])
    append({ type: 'message', message: { role: 'user', at: now(), content: line } })
    append({ type: 'message', message: { role: 'assistant', at: now(), content: `FAKE_PI_RECV:${line}`, model: 'fake' } })
    if (line.trim() === 'exit') process.exit(0)
    process.stdout.write(`FAKE_PI_RECV:${line}\r\n`)
  }
})
process.stdin.on('end', () => process.exit(0))
setInterval(() => {}, 1 << 30)
