// A tucked window morphing into its corner (pip-main.js's cornerMorph()).
const { test, expect } = require("bun:test")
const { pip } = require("./setup.js")
const { cornerMorph } = pip

test("it starts as the window and ends as the corner, hollowed out round its far point", () => {
  expect(cornerMorph(450, 400, 16, 27, 0)).toMatchObject({ morphW: 450, morphH: 400, morphA: 16, morphE: 16, morphF: 16 })
  expect(cornerMorph(450, 400, 16, 27, 1)).toMatchObject({ morphW: 27, morphH: 27, morphA: 0, morphE: 0, morphF: -27 })
})

test("on the way its round corners never outgrow it", () => {
  for (let p = 0; p <= 1; p += 0.05) {
    const m = cornerMorph(450, 400, 16, 27, p)
    expect(Math.max(m.morphA, m.morphE, Math.abs(m.morphF))).toBeLessThanOrEqual(Math.min(m.morphW, m.morphH))
  }
})
