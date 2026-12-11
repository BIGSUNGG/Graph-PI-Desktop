import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  INITIAL_VIEWPORT,
  ZOOM_MAX,
  ZOOM_MIN,
  clampViewport,
  fitScale,
  isInitial,
  panBy,
  toTransform,
  wheelFactor,
  zoomAt,
} from './viewport.ts'

/* ---------- 보드 팬·줌 계산(UX-04) ---------- */

const AREA = { width: 1000, height: 800 }
const TALL = { width: 800, height: 1600 }

function near(actual: number, expected: number, message: string): void {
  assert.ok(Math.abs(actual - expected) < 0.001, `${message}: ${actual} !== ${expected}`)
}

test('배율 1은 내용 폭을 영역 폭에 맞추고, 좁은 내용은 늘리지 않는다', () => {
  assert.equal(fitScale(AREA, TALL), 1)
  near(fitScale({ width: 500, height: 800 }, TALL), 0.625, '폭 비율')
  assert.equal(fitScale(AREA, { width: 400, height: 200 }), 1)
  assert.equal(fitScale({ width: 0, height: 0 }, TALL), 0)
  assert.equal(fitScale(AREA, { width: 0, height: 0 }), 0)
})

test('변환은 좁은 축을 가운데, 짧은 세로를 위에 붙인다', () => {
  const tall = toTransform(INITIAL_VIEWPORT, AREA, TALL)
  assert.equal(tall.tx, 100)
  near(tall.ty, 0, '짧은 세로는 위')
  assert.equal(tall.s, 1)
  assert.deepEqual(toTransform(INITIAL_VIEWPORT, AREA, { width: 400, height: 200 }), { tx: 300, ty: 0, s: 1 })
})

test('확대는 앵커 아래의 내용 점을 유지한다', () => {
  const next = zoomAt(INITIAL_VIEWPORT, 1.2, { x: 500, y: 400 }, AREA, TALL, [{ x: 400, y: 400 }])
  assert.equal(next.zoom, 1.2)
  assert.equal(next.vx, 0)
  near(next.vy, (400 * 1.2 - 400) / 1.2, '세로 이동')
  const transform = toTransform(next, AREA, TALL)
  near((400 - transform.ty) / transform.s, 400, '앵커의 내용 y')
})

test('확대 상한·하한에서는 같은 보기를 돌려준다', () => {
  const top = { zoom: ZOOM_MAX, vx: 0, vy: 0 }
  assert.equal(zoomAt(top, 1.2, { x: 500, y: 400 }, AREA, TALL, []), top)
  const bottom = { zoom: ZOOM_MIN, vx: 0, vy: 0 }
  assert.equal(zoomAt(bottom, 1 / 1.2, { x: 500, y: 400 }, AREA, TALL, []), bottom)
})

test('드래그는 내용이 움직이는 방향으로 보기를 민다', () => {
  const start = { zoom: 2, vx: 100, vy: 200 }
  const next = panBy(start, 100, 100, AREA, TALL, [])
  assert.deepEqual(next, { zoom: 2, vx: 50, vy: 150 })
  assert.deepEqual(toTransform(next, AREA, TALL), { tx: -100, ty: -300, s: 2 })
})

test('맞는 축은 이동을 0으로 두고 배율을 0.5~3으로 자른다', () => {
  const shrunk = clampViewport({ zoom: 0.1, vx: 999, vy: 999 }, { width: 400, height: 400 }, TALL, [])
  assert.equal(shrunk.zoom, ZOOM_MIN)
  assert.equal(shrunk.vx, 0)
  assert.equal(shrunk.vy, 0)

  const panned = clampViewport({ zoom: 2, vx: 9999, vy: 9999 }, { width: 400, height: 400 }, TALL, [])
  assert.equal(panned.zoom, 2)
  assert.equal(panned.vx, 800 - 400)
  assert.equal(panned.vy, 1600 - 400)
})

test('보이는 세션 노드가 없으면 가장 가까운 노드를 8px 안쪽으로 당긴다', () => {
  const vp = clampViewport(INITIAL_VIEWPORT, AREA, TALL, [{ x: 400, y: 1500 }])
  assert.equal(vp.zoom, 1)
  assert.equal(vp.vx, 0)
  assert.equal(vp.vy, 1500 - 800 + 8)
})

test('휠 delta 는 ×1.2 걸음으로 바뀌고, 처음 보기는 배율 1·이동 0 이다', () => {
  near(wheelFactor(-100), 1.2, '위로 굴림')
  near(wheelFactor(100), 1 / 1.2, '아래로 굴림')
  assert.equal(wheelFactor(0), 1)
  assert.equal(isInitial(INITIAL_VIEWPORT), true)
  assert.equal(isInitial({ zoom: 1.2, vx: 0, vy: 0 }), false)
  assert.equal(isInitial({ zoom: 1, vx: 0, vy: 0.6 }), false)
})
