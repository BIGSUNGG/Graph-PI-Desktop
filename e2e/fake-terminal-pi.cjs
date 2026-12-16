// e2e 용 가짜 pi: --list-models 는 표를, 그 외(터미널 실행)는 TTY 로 살아 있으며
// 입력 줄을 세션 JSONL 에 user·assistant 메시지로 남기고 터미널에 메아리친다.
const fs = require('node:fs')
const path = require('node:path')

const TABLE = [
  'provider      model                          context  max-out  thinking  images',
  'anthropic     claude-haiku-5-5               1M       128K     yes       yes',
].join('\n')

if (process.argv.includes('--list-models')) {
  process.stdout.write(TABLE + '\n')
  process.exit(0)
}

const argv = process.argv.slice(2)
const flag = (name) => {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : null
}

const log = process.env.GP_FAKE_PI_LOG
if (log) {
  fs.appendFileSync(log, JSON.stringify({ argv, cwd: process.cwd() }) + '\n')
}

const now = () => new Date().toISOString()
const isoStamp = () => now().replace(/[:.]/g, '-')
const firstAt = argv.find((arg) => arg.startsWith('@') && fs.existsSync(arg.slice(1)))
const firstText = firstAt === undefined ? '' : fs.readFileSync(firstAt.slice(1), 'utf8').trim()
const resumeFile = flag('--session')
const explicitId = argv.includes('--session-id') ? flag('--session-id') : null
const resumePath = resumeFile !== null && fs.existsSync(resumeFile) ? resumeFile : null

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
  if (resumePath !== null) return resumePath
  const root = process.env.PI_SESSIONS_DIR ?? process.env.PI_CODING_AGENT_SESSION_DIR
  if (root === undefined || root === '') return null
  fs.mkdirSync(root, { recursive: true })
  const id = explicitId ?? `fake-${process.pid}`
  // 진짜 pi 처럼 같은 --session-id 면 이미 있는 세션 파일을 이어 쓴다(재개가 파일을 둘로 늘리지 않는다).
  if (explicitId !== null) {
    const existing = findSessionFile(root, explicitId)
    if (existing !== null) return existing
  }
  return path.join(root, `${isoStamp()}_${id}.jsonl`)
}
const file = sessionFile()
const sessionId = explicitId ?? (file === null ? `fake-${process.pid}` : path.basename(file, '.jsonl').replace(/^\d{4}-\d{2}-\d{2}T[^-]+-[^-]+-[^-]+-\d{3}Z_/, ''))

function append(record) {
  if (file === null) return
  fs.appendFileSync(file, JSON.stringify(record) + '\n')
}

if (file !== null && !fs.existsSync(file)) {
  append({ type: 'session', version: 3, id: sessionId, cwd: process.cwd(), timestamp: now() })
}
if (firstText !== '') {
  append({ type: 'message', message: { role: 'user', at: now(), content: firstText } })
}

process.stdout.write('\r\n──────── fake pi ────────\r\n')
process.stdout.write('FAKE_PI_READY\r\n')
process.stdin.setEncoding('utf8')
let buf = ''
process.stdin.on('data', (chunk) => {
  buf += chunk
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).replace(/\r$/, '')
    buf = buf.slice(i + 1)
    if (line.trim() === '') continue
    const received = `FAKE_PI_RECV:${line}`
    append({ type: 'message', message: { role: 'user', at: now(), content: line } })
    append({ type: 'message', message: { role: 'assistant', at: now(), content: received, model: 'fake' } })
    if (line.trim() === 'exit') process.exit(0)
    process.stdout.write(received + '\r\n')
  }
})
process.stdin.on('end', () => process.exit(0))
setInterval(() => {}, 1 << 30)
