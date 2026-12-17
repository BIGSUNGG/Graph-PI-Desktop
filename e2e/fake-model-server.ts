/**
 * 로컬 가짜 OpenAI-completions 서버. 런처가 실제 pi SDK 로 부른 모델 요청을 기록하고 짧게 응답한다.
 * e2e 가 모델 자격 증명·네트워크 없이 자동 이어하기 두 경로를 실제 런처로 확인할 때 쓴다.
 */
import { createServer } from 'node:http'

export type FakeModelRequest = { body: string; messages: unknown[] }

export type FakeModelServer = {
  port: number
  baseUrl: string
  requests: FakeModelRequest[]
  waitForRequests(count: number, timeoutMs?: number): Promise<void>
  waitForRequest(predicate: (request: FakeModelRequest) => boolean, timeoutMs?: number): Promise<FakeModelRequest>
  close(): Promise<void>
}

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function startFakeModelServer(): Promise<FakeModelServer> {
  const requests: FakeModelRequest[] = []
  const server = createServer((req, res) => {
    void (async () => {
      const url = req.url ?? '/'
      if (req.method === 'POST' && url.includes('/chat/completions')) {
        const body = await readBody(req)
        let messages: unknown[] = []
        try {
          const parsed = JSON.parse(body) as { messages?: unknown[] }
          messages = Array.isArray(parsed.messages) ? parsed.messages : []
        } catch {
          // 본문이 JSON 이 아니어도 기록하고 응답한다.
        }
        requests.push({ body, messages })
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
        const chunk = (delta: Record<string, unknown>, finish: string | null): string =>
          `data: ${JSON.stringify({
            id: 'chatcmpl-e2e',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'echo',
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`
        res.write(chunk({ role: 'assistant', content: 'OK' }, null))
        res.write(chunk({}, 'stop'))
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      if (url.includes('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'echo', object: 'model' }] }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'not found' }))
    })().catch(() => {
      res.writeHead(500)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address !== 'object') throw new Error('fake model server 주소를 얻지 못했습니다')

  const waitForRequest = async (
    predicate: (request: FakeModelRequest) => boolean,
    timeoutMs = 30_000,
  ): Promise<FakeModelRequest> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const found = requests.find(predicate)
      if (found !== undefined) return found
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`가짜 모델 요청을 기다리다 시간 초과 (받은 요청 ${requests.length}개)`)
  }

  return {
    port: address.port,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    waitForRequests: async (count, timeoutMs = 30_000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (requests.length >= count) return
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      throw new Error(`가짜 모델 요청 ${count}개를 기다리다 시간 초과 (받은 요청 ${requests.length}개)`)
    },
    waitForRequest,
    close: async () => {
      server.closeAllConnections?.()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
