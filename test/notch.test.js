const { test, expect } = require("bun:test")
const { pip } = require("./setup.js")
const { hangingPath, notchShapes, LIFT } = pip

const commands = (path) => path.match(/[A-Z]/g).join("")
const at = { x: 500, y: -LIFT, width: 440, height: 520 }
const notch = { x: 650, y: 0, width: 200, height: 38 }

test("out and in have the same segments, so CSS can morph between them", () => {
  for (const drop of [0, notch.height]) {
    const { out, into } = notchShapes(at, notch, drop)
    expect(commands(hangingPath(out))).toBe(commands(hangingPath(into)))
  }
  // And with or without a black menu bar, so switching morphs too.
  expect(commands(hangingPath(notchShapes(at, notch, 0).out))).toBe(commands(hangingPath(notchShapes(at, notch, 38).out)))
})

test("under a black menu bar the shoulders start at the bar's bottom edge", () => {
  const plain = hangingPath(notchShapes(at, notch, 0).out)
  const blended = hangingPath(notchShapes(at, notch, notch.height).out)
  // Both start at the top of the screen, across the whole window.
  expect(plain.startsWith(`M 0 ${LIFT} L 440 ${LIFT}`)).toBe(true)
  expect(blended.startsWith(`M 0 ${LIFT} L 440 ${LIFT} L 440 ${LIFT + notch.height}`)).toBe(true)
  // Without the bar, there's no drop before the shoulder.
  expect(plain.startsWith(`M 0 ${LIFT} L 440 ${LIFT} L 440 ${LIFT} C`)).toBe(true)
})

test("in, under a black menu bar, it's the notch with round bottom corners, all inside the bar", () => {
  const { into } = notchShapes(at, notch, notch.height)
  expect(into).toMatchObject({ left: 150, right: 350, bottom: LIFT + notch.height, shoulder: 0 })
  expect(into.radius).toBeGreaterThan(0)
  // The corners fit between where the sides start and the bar's edge.
  expect(LIFT + into.drop + into.shoulder + into.radius).toBeLessThanOrEqual(into.bottom)
})

test("going in under a black menu bar, the corners never cross over", () => {
  const { out, into } = notchShapes(at, notch, notch.height)
  for (let t = 0; t <= 1; t += 0.05) {
    const mix = (k) => out[k] + (into[k] - out[k]) * t
    expect(mix("bottom") - (LIFT + mix("drop"))).toBeGreaterThanOrEqual(mix("shoulder") + mix("radius") - 1e-9)
  }
})
