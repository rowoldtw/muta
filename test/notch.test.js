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

test("in, under a black menu bar, it's just the notch's own rectangle", () => {
  const { into } = notchShapes(at, notch, notch.height)
  expect(into).toMatchObject({ left: 150, right: 350, bottom: LIFT + notch.height, shoulder: 0, radius: 0 })
})
