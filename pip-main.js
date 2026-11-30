/*
 * The preview window's movement, run in Electron's main process, where the
 * window lives: moving it from there takes no round trip, so it follows a
 * drag or swipe every frame and its spring runs on its own clock, whatever
 * the page is doing.
 *
 * Drags follow the cursor itself. Swipes come from pip-helper, which sees
 * the trackpad's own events: the moment the fingers touch, every movement,
 * and the moment they lift. While a swipe carries the window, the cursor
 * rides along on the top bar, so the swipe keeps landing on it instead of
 * scrolling whatever the window has left behind.
 *
 * Let go and the window coasts on with your momentum (UIKit's projection)
 * and springs to the nearest of five spots: the corners and the top
 * middle. Thrown past the left or right edge, it tucks away
 * there, leaving a handle that slides up and down its side. Landed at the
 * top middle of a screen with a camera notch, it morphs up into the notch,
 * and grows back out while the cursor is on the notch or a link is hovered.
 */
const { BrowserWindow, screen, systemPreferences } = require("electron")
const { spawn } = require("child_process")
const readline = require("readline")
const fs = require("fs")
const os = require("os")
const path = require("path")

const MARGIN = 12
/**
 * The bottom bar's menu (openMenu()): its own small window over the preview,
 * centred on the bar's name button so it straddles the window's bottom edge.
 * Its size, corners, how far it keeps from the screen's edges, and how it
 * grows out of the button and shrinks back (ms, cubic-bezier points).
 */
const MENU = {
  width: 300,
  height: 280,
  radius: 12,
  screenMargin: 8,
  open: { ms: 300, curve: [0.32, 0.72, 0, 1] },
  close: { ms: 200, curve: [0.4, 0, 0.2, 1] },
  /** After the cursor leaves the menu, how long before it closes. */
  leaveMs: 250,
}
/**
 * The menu window's page: the list over macOS's own menu material
 * (glass.node's panel(), behind the page), tinted like the preview's frame,
 * its outline growing from the button's to its own.
 */
const MENU_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
:root { --ink: 255 255 255; --frame: 44 44 46; --darkness: 0.55; }
:root.light { --ink: 0 0 0; --frame: 242 242 245; }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden;
  font: 12px -apple-system, system-ui, sans-serif; -webkit-font-smoothing: antialiased; cursor: default; user-select: none; }
#menu { position: absolute; inset: 0; border-radius: var(--radius); overflow: hidden; display: flex; }
#menu::before { content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none;
  background: rgb(var(--frame) / calc(var(--darkness) * 0.25));
  box-shadow: inset 0 0 0 0.5px rgb(var(--ink) / 0.1); }
#list { position: relative; flex: 1; overflow-y: auto; padding: 5px; scrollbar-width: none;
  -webkit-mask-image: linear-gradient(transparent, black 10px, black calc(100% - 10px), transparent); }
.group { padding: 7px 8px 3px 24px; color: rgb(var(--ink) / 0.42); font-size: 11px; font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.group:not(:first-child) { margin-top: 5px; border-top: 1px solid rgb(var(--ink) / 0.08); padding-top: 8px; }
.item { position: relative; padding: 4px 8px 4px 24px; border-radius: 7px; color: rgb(var(--ink) / 0.85);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.item.sub { padding-left: 38px; }
.item:hover { background: rgb(var(--ink) / 0.12); color: rgb(var(--ink)); }
.item.current { color: rgb(var(--ink)); font-weight: 600; }
.item.current::before { content: ""; position: absolute; left: 8px; top: 50%; width: 10px; height: 10px; translate: 0 -50%;
  background: currentColor; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M1.5 5.2 4 7.6 8.6 2.4' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / contain no-repeat; }
#ghost { position: absolute; display: grid; place-items: center; padding: 0 8px; box-sizing: border-box; white-space: nowrap;
  overflow: hidden; color: rgb(var(--ink)); font-weight: 500; pointer-events: none; }
</style></head><body><div id="menu"><div id="list"></div><div id="ghost"></div></div><script>
const { ipcRenderer } = require("electron")
const send = (...a) => ipcRenderer.send("muta-menu", ...a)
const menu = document.getElementById("menu"), list = document.getElementById("list"), ghost = document.getElementById("ghost")
let d = null
const inset = (c) => "inset(" + c.y + "px " + (d.width - c.x - c.width) + "px " + (d.height - c.y - c.height) + "px " + c.x + "px round " + c.r + "px)"
const whole = () => inset({ x: 0, y: 0, width: d.width, height: d.height, r: d.radius })
const cancel = () => [menu, list, ghost].forEach((e) => e.getAnimations().forEach((a) => a.cancel()))
window.mutaMenu = {
  prepare(data) {
    d = data
    document.documentElement.className = d.dark ? "dark" : "light"
    document.documentElement.style.setProperty("--darkness", d.darkness)
    document.documentElement.style.setProperty("--radius", d.radius + "px")
    document.body.style.fontFamily = d.font
    list.textContent = ""
    let group = "", current = null
    d.items.forEach((it, i) => {
      if (it.group !== group) { group = it.group; const g = list.appendChild(document.createElement("div")); g.className = "group"; g.textContent = group }
      const row = list.appendChild(document.createElement("div"))
      row.className = "item" + (it.depth ? " sub" : "") + (it.current ? " current" : "")
      row.textContent = it.name
      row.addEventListener("click", () => send("pick", i))
      if (it.current) current = row
    })
    ghost.textContent = d.name
    Object.assign(ghost.style, { left: d.from.x + "px", top: d.from.y + "px", width: d.from.width + "px", height: d.from.height + "px" })
    cancel()
    menu.style.clipPath = inset(d.from)
    list.style.opacity = 0
    ghost.style.opacity = 1
    if (current) list.scrollTop = current.offsetTop - (list.clientHeight - current.offsetHeight) / 2
  },
  grow(ms, curve) {
    const easing = "cubic-bezier(" + curve.join(",") + ")"
    cancel()
    menu.style.clipPath = whole()
    list.style.opacity = 1
    ghost.style.opacity = 0
    menu.animate([{ clipPath: inset(d.from) }, { clipPath: whole() }], { duration: ms, easing })
    list.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms * 0.7, delay: ms * 0.3, easing: "ease-out", fill: "backwards" })
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms * 0.4, easing: "ease-out" })
  },
  shrink(ms, curve) {
    const easing = "cubic-bezier(" + curve.join(",") + ")"
    const now = getComputedStyle(menu).clipPath
    cancel()
    menu.style.clipPath = inset(d.from)
    list.style.opacity = 0
    ghost.style.opacity = 1
    menu.animate([{ clipPath: now }, { clipPath: inset(d.from) }], { duration: ms, easing })
    list.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms * 0.5, easing: "ease-out" })
    ghost.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms * 0.4, delay: ms * 0.6, easing: "ease-out", fill: "backwards" })
  },
}
document.documentElement.addEventListener("mouseleave", () => send("leave"))
document.documentElement.addEventListener("mouseenter", () => send("enter"))
document.addEventListener("mousemove", () => send("enter"), { passive: true })
</script></body></html>`
/** Pulling a tucked handle this far (px) away from its side brings the window back out. */
const PULL_OUT = 40
/** Taken off the notch, how far sideways (px) it can go before it's back below the menu bar. */
const CEILING_FALLOFF = 120
/** The most a window can be pulled past the bottom of the screen (px). */
const RUBBER_MAX = 120
/**
 * Tucked, the window morphs into a corner of the screen, turning black, and
 * becomes it: Rooibos's own corner, when it's drawing one there, or else one
 * of the window's own, this round (pt; the MacBook's, which Rooibos gives
 * every corner), rounding out to this under the cursor.
 */
const CORNER_R = 27
const CORNER_PEEK_R = 46
/** The corner takes the cursor this far round it (px). */
const CORNER_REACH = 14
/** Morphing in or out of the corner: on a spring this quick (s). */
const MORPH_RESPONSE = 0.42
/** Going in, it turns black over this, this far in (ms); coming out, the black goes first. */
const MORPH_BLACK_MS = 200
const MORPH_BLACK_DELAY_MS = 120
/** Coast distance = velocity (px/s) × this (UIKit's normal deceleration, 0.998/ms). */
const PROJECTION_S = 0.998 / (1 - 0.998) / 1000
/** The landing spring: critically damped, this response (s). */
const SPRING_RESPONSE = 0.42
/** Velocity is measured over this much of the gesture's end (ms). */
const VELOCITY_WINDOW_MS = 80
/** A swipe starting this close to the window's top moves it. */
const BAR = 44
/** Docked at the notch, the window grows out for this long after a link is hovered (ms)... */
const PEEK_MS = 2000
/** ...and stays out this long after the cursor leaves it (ms), as Muta's notch did. */
const LEAVE_MS = 100
/** Coming out of the notch takes this long, along this curve, and going in this long, along this one (styles.css). */
const EXPAND_MS = 340
const OUT_CURVE = [0.2, 0.9, 0.1, 1]
const SHRINK_MS = 360
// Quick off the mark and settling into the notch, like a critically damped spring (Muta's notch closed on one).
const IN_CURVE = [0.25, 0.75, 0.3, 1]
/** The docked tint's black fades out as it comes out of the notch, and back in going in (ms). */
const BLACK_OUT_MS = 220
const BLACK_IN_MS = 120
/** Going in, the page fades out this quickly, ahead of the shape (ms). */
const CONTENT_OUT_MS = 70
/** The docked tint is solid black this far past the notch (px). */
const TINT_SOLID_PAST = 6
/** The glass fades in or out over this (ms). */
const GLASS_FADE_MS = 120
/** How often a docked window checks where the cursor is (ms). */
const NOTCH_POLL_MS = 50
/**
 * Docked, the window is shaped like the notch: it starts this far above the
 * screen (px), so macOS's own rounded window corners are out of sight...
 */
const LIFT = 28
/** ...and curves out into the top of the screen with shoulders this round (px). */
const SHOULDER = 14
/** In the notch: its shoulders, and its bottom corners (px). */
const NOTCH_SHOULDER = 6
const NOTCH_RADIUS = 10
/** How far (px) the light round the notch reaches past it (an agent finishing while the window's in). */
const NOTCH_RING = 3
/** Docked, the blur: like Siri's, a macOS material blurred far more than usual (px), without its grey tint or glare. */
const DOCKED_MATERIAL = 13
const DOCKED_BLUR = 40
/** Frame interval for following a drag and running the spring (ms). */
const TICK_MS = 1000 / 120

// NSEvent.Phase
const BEGAN = 1
const CHANGED = 4
const ENDED = 8
const CANCELLED = 16

class Tracker {
  constructor() {
    this.samples = []
  }
  add(x, y, t) {
    this.samples.push({ x, y, t })
    while (this.samples.length > 2 && t - this.samples[0].t > VELOCITY_WINDOW_MS)
      this.samples.shift()
  }
  /** px/s */
  velocity() {
    const s = this.samples
    if (s.length < 2) return { x: 0, y: 0 }
    const a = s[0]
    const b = s[s.length - 1]
    // A last sample long after the motion stopped means it stopped.
    const dt = Math.max(b.t - a.t, 8) / 1000
    return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt }
  }
}

/**
 * glass.node, loaded from a copy named after its build: a native module stays
 * loaded for the life of the process, so a rebuild gets a new name.
 */
function loadGlass(dir) {
  try {
    const src = path.join(dir, "glass.node")
    const copy = path.join(os.tmpdir(), `muta-glass-${fs.statSync(src).mtimeMs}.node`)
    if (!fs.existsSync(copy)) fs.copyFileSync(src, copy)
    return require(copy)
  } catch {
    return null // not built or downloaded (yet): the window goes without glass
  }
}

const workArea = (b) => screen.getDisplayMatching(b).workArea

/** One of the resting spots for a window of b's size: col and row are 0, 0.5 or 1. */
function spot(col, row, b) {
  const a = workArea(b)
  return {
    x: Math.round(a.x + MARGIN + (a.width - b.width - 2 * MARGIN) * col),
    y: Math.round(a.y + MARGIN + (a.height - b.height - 2 * MARGIN) * row),
    width: b.width,
    height: b.height,
  }
}

/** The point, or the nearest point to it that's on a screen. */
function onScreen(p) {
  const on = (d) => inside(p, d.bounds)
  if (screen.getAllDisplays().some(on)) return p
  const b = screen.getDisplayNearestPoint(p).bounds
  return {
    x: Math.min(Math.max(p.x, b.x + 1), b.x + b.width - 2),
    y: Math.min(Math.max(p.y, b.y + 1), b.y + b.height - 2),
  }
}

/**
 * The notch's shape as an SVG path: from the top of the screen (LIFT down
 * the window; nothing is drawn above it, where another display may be),
 * straight down drop px (the height of a black menu bar it grows out of, or
 * 0), then concave shoulders of radius s into sides at left and right, down
 * to bottom, with corners of radius b. Every shape has the same segments, so
 * CSS can morph one into another.
 */
function hangingPath({ left, right, bottom, shoulder: s, radius: b, drop = 0 }) {
  const k = 0.5523
  const n = (v) => Math.round(v * 100) / 100
  const top = LIFT + drop
  const pts = [
    ["M", left - s, LIFT],
    ["L", right + s, LIFT],
    ["L", right + s, top],
    ["C", right + s - s * k, top, right, top + s - s * k, right, top + s],
    ["L", right, bottom - b],
    ["C", right, bottom - b + b * k, right - b + b * k, bottom, right - b, bottom],
    ["L", left + b, bottom],
    ["C", left + b - b * k, bottom, left, bottom - b + b * k, left, bottom - b],
    ["L", left, top + s],
    ["C", left, top + s - s * k, left - s + s * k, top, left - s, top],
  ]
  return pts.map(([c, ...v]) => `${c} ${v.map(n).join(" ")}`).join(" ") + " Z"
}

/**
 * The docked window's shapes, in its own coordinates (at: its bounds, rect:
 * the notch's), hanging drop px lower under a black menu bar. Out: the
 * window less its shoulders. In: the notch; under a black bar, the notch
 * with its rounded bottom corners and no shoulders, ending at the bar's
 * edge, so it's all hidden in the bar and its corners stay round all the
 * way in.
 */
function notchShapes(at, rect, drop = 0) {
  const left = rect.x - at.x
  const shape = (l, r, bottom, s, b, d = drop) => ({ left: l, right: r, bottom, shoulder: s, radius: b, lift: LIFT, drop: d })
  return {
    out: shape(SHOULDER, at.width - SHOULDER, at.height, SHOULDER, SHOULDER + 2),
    into: drop
      ? shape(left, left + rect.width, LIFT + rect.height, 0, NOTCH_RADIUS, Math.max(0, drop - NOTCH_RADIUS))
      : shape(left, left + rect.width, LIFT + rect.height, NOTCH_SHOULDER, NOTCH_RADIUS),
  }
}

/**
 * The tucked window's shape p of the way into its corner (0, the window as
 * it is, w × h with corners radius round; 1, the corner itself: a square the
 * corner's radius r, hollowed out round its far point, as the screen's
 * rounded corner is), for glass.node's corner morph: its size, its corner in
 * the screen's corner, the two on the screen's edges, and the far one (round,
 * or negative, hollowed).
 */
function cornerMorph(w, h, radius, r, p) {
  const lerp = (a, b) => a + (b - a) * p
  return { morph: 1, morphW: lerp(w, r), morphH: lerp(h, r), morphA: lerp(radius, 0), morphE: lerp(radius, 0), morphF: lerp(radius, -r) }
}

/** How far past a limit a rubber band lets you go (iOS's formula): less and less, never more than RUBBER_MAX. */
const rubber = (d) => (1 - 1 / ((d * 0.55) / RUBBER_MAX + 1)) * RUBBER_MAX

const reduceMotion = () => {
  try {
    return !!systemPreferences.getAnimationSettings().prefersReducedMotion
  } catch {
    return false
  }
}

const inside = (p, b, pad = 0) =>
  p.x >= b.x - pad && p.x < b.x + b.width + pad && p.y >= b.y - pad && p.y < b.y + b.height + pad

/** Whether a window at b tucks into its side's bottom corner (else the top one). */
const tucksLow = (b) => {
  const a = workArea(b)
  return b.y + b.height / 2 > a.y + a.height / 2
}

/**
 * Tucked: flush in a corner of the screen on side, all of it on screen
 * (shown as just an arc along the corner, Pip.tuckIn()). The top corners sit
 * under the menu bar, like Rooibos's. A window partly off screen is pulled
 * back on by macOS as Spaces switch; this one has nowhere to be pulled from.
 */
function tuckedBounds(b, side) {
  const d = screen.getDisplayMatching(b).bounds
  const a = workArea(b)
  const x = side === "left" ? d.x : d.x + d.width - b.width
  const y = tucksLow(b) ? d.y + d.height - b.height : a.y
  return { ...b, x, y }
}

class Pip {
  /**
   * windowId: the preview window.
   * dir: this plugin's folder (pip-helper and glass.node).
   * glass: glass.node's options for the window's look, or null for none.
   * swipes: whether two-finger swipes on the top bar move the window.
   * state: { bounds, tucked, notched } where it was left.
   * onSettle({ bounds, tucked, notched }): where it was put, to keep.
   */
  constructor({ windowId, dir, glass, swipes, state, onSettle, pace = 1, peekCorner = true }) {
    this.peekCorner = peekCorner
    /** Every animation's length is multiplied by this (Settings → Animation speed). */
    this.pace = pace
    this.window = BrowserWindow.fromId(windowId)
    /** The window's native handle, for glass.node (a fresh Buffer each time it's asked for). */
    this.handle = this.window.getNativeWindowHandle()
    this.dir = dir
    this.native = loadGlass(dir)
    this.setGlass(glass)
    // Clicks in it don't bring Obsidian forward over the app you're in.
    if (this.native) this.native.preventActivation(this.window.getNativeWindowHandle())
    this.state = {
      bounds: state.bounds || null,
      tucked: state.tucked || null,
      notched: !!state.notched,
    }
    this.notch = null
    this.onSettle = onSettle
    this.timer = null
    this.spring = null
    this.drag = null
    this.swipe = null
    this.helper = null
    this.setSwipes(swipes)
    this.tuck = null
    // Tucked where it was left: just its corner's arc, at once. macOS can
    // nudge a window as it first appears, so it's put back in its corner then.
    if (this.state.tucked) {
      this.tuckIn(this.state.tucked, false)
      setTimeout(() => {
        if (!this.tuck || !this.alive() || this.drag || this.spring || this.swipe) return
        const at = tuckedBounds(this.bounds(), this.tuck.side)
        this.move(at.x, at.y)
      }, 400)
    }
    // Docked at the notch: shown for the hover that opened it, then into the notch.
    if (this.state.notched) {
      const rect = this.notchRect(this.bounds())
      if (rect) {
        this.state.bounds = this.dockedBounds(this.bounds(), rect)
        this.raise()
        this.window.setBounds(this.state.bounds)
        // In the notch: the hover that opened it brings it out (main.js, peek()).
        this.dock(0, true)
      } else {
        // No notch on this screen now (lid closed, displays rearranged): an
        // ordinary window at the top middle instead.
        this.state = { bounds: spot(0.5, 0, this.bounds()), tucked: null, notched: false }
        this.window.setBounds(this.state.bounds)
        this.settled()
      }
    }
  }

  alive() {
    return !!(this.window && !this.window.isDestroyed())
  }

  // ── Placement ─────────────────────────────────────────────────────────

  bounds() {
    return this.window.getBounds()
  }

  move(x, y) {
    this.window.setPosition(Math.round(x), Math.round(y))
  }

  /**
   * Where a window following a drag or swipe to (x, y) can actually be:
   * macOS stops windows at the menu bar, so it stops there, and past the
   * bottom of the screen it gives way less and less, like a rubber band.
   * (Sideways it goes freely, to be tucked away.) A window taken off the
   * notch (held.ceiling, from held.ceilingX) starts above the menu bar
   * rather than jumping down; that allowance eases away as it moves
   * sideways from the notch (CEILING_FALLOFF), so it's never left over the
   * menu bar anywhere else along the top.
   */
  limit(x, y, held = null) {
    const b = this.bounds()
    const a = workArea({ ...b, x, y })
    let top = a.y
    if (held && held.ceiling < a.y) {
      const away = Math.min(Math.abs(x - held.ceilingX) / CEILING_FALLOFF, 1)
      top = held.ceiling + (a.y - held.ceiling) * away
    }
    const bottom = a.y + a.height - b.height
    if (y < top) y = top
    else if (y > bottom) y = bottom + rubber(y - bottom)
    return { x, y }
  }

  // ── Throwing ──────────────────────────────────────────────────────────

  /** Coasts on with the velocity, then lands on the nearest spot or tucks away. */
  fling(velocity) {
    if (!this.alive()) return
    const b = this.bounds()
    const a = workArea(b)
    const cx = b.x + b.width / 2 + velocity.x * PROJECTION_S
    const cy = b.y + b.height / 2 + velocity.y * PROJECTION_S
    let target
    if (cx < a.x || cx > a.x + a.width) {
      const side = cx < a.x ? "left" : "right"
      // Into the nearer corner on that side; untucked, it comes back to that corner's spot.
      const out = spot(side === "right" ? 1 : 0, cy < a.y + a.height / 2 ? 0 : 1, b)
      this.state = { bounds: out, tucked: side, notched: false }
      // It flies into the corner, morphing into it as it goes.
      this.settled()
      return this.tuckIn(side, true, tucksLow(out), velocity)
    } else {
      const spots = []
      for (const col of [0, 0.5, 1])
        for (const row of [0, 0.5, 1])
          // The corners and the top middle.
          if (row !== 0.5 && (col !== 0.5 || row === 0)) spots.push(spot(col, row, b))
      const distance = (s) =>
        Math.hypot(s.x + s.width / 2 - cx, s.y + s.height / 2 - cy)
      target = spots.reduce((best, s) => (distance(s) < distance(best) ? s : best))
      // The top middle of a screen with a notch docks it there.
      const top = spot(0.5, 0, b)
      const rect = target.x === top.x && target.y === top.y && this.notchRect(target)
      if (rect) target = this.dockedBounds(target, rect)
      this.state = { bounds: target, tucked: null, notched: !!rect }
    }
    this.settled()
    // macOS can refuse a position on the way (a window leaving the menu bar), so it's put there at the end.
    if (!this.state.notched)
      return this.springTo(target, velocity, () => {
        const b = this.bounds()
        if (this.alive() && (Math.abs(b.x - target.x) > 1 || Math.abs(b.y - target.y) > 1)) this.move(target.x, target.y)
      })
    // It takes on the notch's look on its way up, so arriving is one motion;
    // it only decides whether to go into the notch once it has landed.
    this.landing = true
    this.dock(0)
    this.springTo(target, velocity, () => {
      this.landing = false
      this.ensureAt(target)
      this.pollNotch()
    })
  }

  /**
   * Makes sure a window landing at the notch got there: macOS can briefly
   * refuse to let a window above the menu bar, leaving it stopped where it
   * crossed the top of the screen. It's let up there again and put in place,
   * a few times if need be.
   */
  ensureAt(target, tries = 3) {
    if (!this.alive() || !this.state.notched) return
    const b = this.bounds()
    if (Math.abs(b.x - target.x) <= 1 && Math.abs(b.y - target.y) <= 1) return
    this.raise()
    this.window.setBounds({ ...b, x: target.x, y: target.y })
    if (tries > 1) setTimeout(() => this.ensureAt(target, tries - 1), 60)
  }

  /**
   * Docked, it stays at the notch: macOS can move a window that's partly
   * above the screen back onto it (as windows and Spaces change), leaving
   * it off to one side. It's put straight back.
   */
  holdAtNotch() {
    const at = this.state.bounds
    const b = this.bounds()
    if (!at || (Math.abs(b.x - at.x) <= 1 && Math.abs(b.y - at.y) <= 1)) return
    this.raise()
    this.window.setBounds({ ...b, x: at.x, y: at.y })
  }

  /** Out on its side, at the corner nearest where its handle was slid to. */
  untuck() {
    if (!this.alive() || !this.state.tucked) return
    const col = this.state.tucked === "right" ? 1 : 0
    const full = { ...this.bounds(), ...(this.state.bounds || {}), y: this.bounds().y }
    const out = [0, 1]
      .map((row) => spot(col, row, full))
      .reduce((best, s) => (Math.abs(s.y - full.y) < Math.abs(best.y - full.y) ? s : best))
    this.state = { bounds: out, tucked: null, notched: false }
    this.settled()
    this.tuckOut(out)
  }

  // ── Tucked in a corner ────────────────────────────────────────────────
  //
  // Tucked, the window flies into a corner of the screen and morphs into it
  // as it goes, like the notch: its shape tightens into the corner, its far
  // corner turning from round to hollowed out as the screen's rounded corner
  // is (cornerMorph(), drawn by glass.node's setCornerShape() every frame on
  // the window's own spring), and it turns black, so it ends as the corner.
  // Then Rooibos's own corner is the corner (told which, announceTuck(), it
  // answers that it's drawing it, tuckDrawn()); without it (or with that
  // corner off), the window draws that one corner itself. Under the cursor
  // the trackpad taps, as at the notch, and the corner rounds out (Settings
  // → Peek out of the corner: Rooibos's, or the window's own); a click on it
  // (counted natively: glass.node's clicks()) or a swipe morphs the window
  // back out, and a pull carries on as a drag. It sits flush in the corner,
  // all on screen, so switching Spaces never shows it; the rest of it is
  // see-through and lets clicks through but on the corner.

  /** The tucked corner's square on screen. */
  cornerSquare(t, size = CORNER_R) {
    const b = this.bounds()
    return {
      x: t.side === "left" ? b.x : b.x + b.width - size,
      y: t.low ? b.y + b.height - size : b.y,
      width: size,
      height: size,
    }
  }

  /** Whether glass.node can shape a tucked window (an older one can't: it's just hidden then). */
  canShapeCorner() {
    return !!(this.native && this.native.shape && this.native.blackMenuBarsChange)
  }

  /** Sets the corner shape at once (glass.node); black fades in over it (black) as it becomes the corner. */
  shapeCorner(shape, extra = {}) {
    const t = this.tuck || this.untucking
    if (!t || !this.canShapeCorner() || !this.alive()) return
    try {
      this.native.shape(this.handle, { corner: 1, cornerRight: t.side === "right" ? 1 : 0, cornerBottom: t.low ? 1 : 0, ...shape, ...extra }, 0)
    } catch {}
  }

  /** Nothing of the window (Rooibos draws the corner), or its own black corner, r round. */
  wedgeShape(r) {
    return r ? { wedge: 1, wedgeR: r } : {}
  }

  /** The tucked corner's name ("bottom-right"…), or "". */
  cornerName(t) {
    return t ? `${t.low ? "bottom" : "top"}-${t.side}` : ""
  }

  /** Tells Rooibos which corner holds the preview ("" for none), and whether it's peeking. */
  announceTuck(t) {
    if (!this.native || !this.native.announceTuck) return
    try {
      // Rooibos rounds its corner out only when it's the one being drawn.
      this.native.announceTuck(t ? screen.getDisplayMatching(this.bounds()).id : 0, this.cornerName(t), { peek: t && t.peek && !t.own ? 1 : 0 })
    } catch {}
  }

  /**
   * Whether Rooibos is drawing the tucked corner (else the window draws its
   * own). A top corner is only Rooibos's while its black bar is showing: once
   * the bar has slid away its top corners go up with it, to the top of the
   * screen, and the window's corner, under the menu bar, is its own.
   */
  rooibosDraws(t) {
    try {
      if (!t || !this.native || !this.native.tuckDrawn || this.native.tuckDrawn() !== this.cornerName(t)) return false
      if (t.low || !this.native.blackMenuBars) return true
      return this.native.blackMenuBars().includes(screen.getDisplayMatching(this.bounds()).id)
    } catch {
      return false
    }
  }

  /** The tucked corner as it rests: Rooibos's, or the window's own black one (peeking: rounder). */
  showCorner(t) {
    t.own = !this.rooibosDraws(t)
    const r = t.r || (t.peek ? CORNER_PEEK_R : CORNER_R)
    this.shapeCorner(this.wedgeShape(t.own ? r : 0), { black: 1, fade: 0 })
  }

  /**
   * Morphs the window's shape from p0 to p1 of the way into its corner, on
   * a critically damped spring, stepped every frame; done when it's there.
   */
  morph(p0, p1, done) {
    clearInterval(this.morphTimer)
    const b = this.bounds()
    const radius = (this.glass && this.glass.radius) || 16
    const omega = (2 * Math.PI) / (MORPH_RESPONSE * this.pace)
    const start = performance.now()
    const step = () => {
      const s = (performance.now() - start) / 1000
      const q = 1 - (1 + omega * s) * Math.exp(-omega * s)
      const settled = q > 0.998 || !this.alive()
      this.shapeCorner(cornerMorph(b.width, b.height, radius, CORNER_R, p0 + (p1 - p0) * (settled ? 1 : q)))
      if (settled) {
        clearInterval(this.morphTimer)
        this.morphTimer = null
        done()
      }
    }
    this.morphTimer = setInterval(step, TICK_MS)
    step()
  }

  /**
   * Into the corner (side, low: the bottom one): flies there (with velocity,
   * from a throw) and morphs into it as it goes, turning black. animate
   * false: straight there.
   */
  tuckIn(side, animate, low = tucksLow(this.bounds()), velocity = { x: 0, y: 0 }) {
    if (!this.alive()) return
    if (this.tuck) clearInterval(this.tuck.poll)
    clearTimeout(this.tuckDone)
    clearInterval(this.morphTimer)
    this.morphTimer = null
    this.untucking = null
    const at = tuckedBounds({ ...this.bounds(), ...(this.state.bounds || {}) }, side)
    const clicks = this.native && this.native.clicks ? this.native.clicks(this.handle) : 0
    const t = (this.tuck = { side, low, over: null, peek: false, clicks, own: false, poll: setInterval(() => this.pollTuck(), NOTCH_POLL_MS) })
    this.window.setHasShadow(false)
    this.applyGlass()
    this.announceTuck(t)
    // An older glass.node can't shape it: the window just goes, its corner still taking the cursor.
    if (!this.canShapeCorner()) this.window.setOpacity(0)
    if (!animate || reduceMotion()) {
      this.move(at.x, at.y)
      this.shapeCorner(this.wedgeShape(CORNER_R), { black: 1, fade: 0 })
      setTimeout(() => this.tuck === t && this.showCorner(t), 150)
      return this.pollTuck()
    }
    this.springTo(at, velocity)
    const b = this.bounds()
    this.shapeCorner(cornerMorph(b.width, b.height, (this.glass && this.glass.radius) || 16, CORNER_R, 0), {
      black: 0,
      fade: 0,
      fadeSeconds: this.secs(MORPH_BLACK_MS),
      fadeDelay: this.secs(MORPH_BLACK_DELAY_MS + MORPH_BLACK_MS),
    })
    clearTimeout(this.blackTimer)
    this.blackTimer = setTimeout(
      () => this.tuck === t && this.shapeCorner({ keep: 1 }, { black: 1, blackSeconds: this.secs(MORPH_BLACK_MS) }),
      this.secs(MORPH_BLACK_DELAY_MS) * 1000
    )
    this.morph(0, 1, () => {
      this.showCorner(t)
      this.pollTuck()
    })
  }

  /**
   * Out of the corner: morphs back out of it, the black going, the page
   * fading in, then lands on out (its spot); out null (a pull turned into a
   * drag): straight back, where it is.
   */
  tuckOut(out = null) {
    if (!this.tuck) return
    const t = this.tuck
    clearInterval(t.poll)
    clearInterval(this.morphTimer)
    clearInterval(this.bulgeTimer)
    clearTimeout(this.blackTimer)
    this.morphTimer = null
    this.untucking = t
    this.tuck = null
    this.window.setIgnoreMouseEvents(false)
    this.announceTuck(null)
    const land = () => this.tuckOutDone()
    if (!out || reduceMotion()) {
      this.shapeCorner({ whole: 1 }, { black: 0, fade: 1 })
      if (out) this.move(out.x, out.y)
      return this.tuckOutDone()
    }
    const b = this.bounds()
    this.shapeCorner(cornerMorph(b.width, b.height, (this.glass && this.glass.radius) || 16, CORNER_R, 1), {
      black: 0,
      blackSeconds: this.secs(MORPH_BLACK_MS),
      fade: 1,
      fadeSeconds: this.secs(MORPH_BLACK_MS),
      fadeDelay: this.secs(MORPH_BLACK_MS / 2),
    })
    // It flies to its spot as it morphs out, its shape held to its own corner.
    this.springTo(out, { x: 0, y: 0 })
    this.morph(1, 0, land)
    // However it goes, it's whole again once it's out.
    clearTimeout(this.tuckDone)
    this.tuckDone = setTimeout(land, MORPH_RESPONSE * this.pace * 2000)
  }

  /** Back out: no mask, the window all there and its shadow back. */
  tuckOutDone() {
    clearTimeout(this.tuckDone)
    if (this.tuck || !this.alive() || !this.untucking) return
    clearInterval(this.morphTimer)
    this.morphTimer = null
    this.window.setHasShadow(true)
    this.applyGlass()
    this.shapeCorner({}, { clear: 1, fade: 1 })
    this.window.setOpacity(1)
    this.untucking = null
  }

  /**
   * Tucked, the window lets clicks through but on its corner (and while
   * it's held). The cursor arriving there taps the trackpad, as at the notch,
   * and the corner rounds out while it's there (Peek out of the corner); a
   * click on it brings the window back.
   */
  pollTuck() {
    const t = this.tuck
    if (!t || !this.alive() || this.morphTimer) return
    // Rooibos started (or stopped) drawing the corner: the window's own goes (or comes).
    if (t.over !== null && t.own === this.rooibosDraws(t)) this.showCorner(t)
    const c = screen.getCursorScreenPoint()
    // The corner takes the cursor a little way round it (further while it's rounded out to peek).
    const reach = (t.peek ? CORNER_PEEK_R : CORNER_R) + CORNER_REACH
    const over = !!(this.drag || this.swipe) || inside(c, this.cornerSquare(t, reach))
    if (over && !this.drag && this.native && this.native.clicks) {
      const clicks = this.native.clicks(this.handle)
      if (clicks > t.clicks) return this.untuck()
      t.clicks = clicks
    }
    if (over === t.over) return
    const first = t.over === null
    t.over = over
    this.window.setIgnoreMouseEvents(!over)
    if (first && !over) return
    if (over && this.native && this.native.haptic) this.native.haptic()
    const peek = over && this.peekCorner !== false
    if (peek === t.peek) return
    t.peek = peek
    this.announceTuck(t)
    if (t.own) this.bulge(peek ? CORNER_PEEK_R : CORNER_R)
  }

  /** The window's own corner rounds out to (or back from) r on a quick spring. */
  bulge(r) {
    clearInterval(this.bulgeTimer)
    const t = this.tuck
    if (!t) return
    const from = t.r || CORNER_R
    if (reduceMotion()) {
      t.r = r
      return this.shapeCorner(this.wedgeShape(r))
    }
    const omega = (2 * Math.PI) / (0.3 * this.pace)
    const start = performance.now()
    this.bulgeTimer = setInterval(() => {
      const s = (performance.now() - start) / 1000
      const p = 1 - (1 + omega * s) * Math.exp(-omega * s)
      t.r = from + (r - from) * Math.min(p, 1)
      this.shapeCorner(this.wedgeShape(t.r))
      if (p > 0.999 || this.tuck !== t) clearInterval(this.bulgeTimer)
    }, TICK_MS)
  }

  /** Settings → Peek out of the corner. */
  setPeek(on) {
    this.peekCorner = on
  }

  settled() {
    try {
      this.onSettle({ ...this.state })
    } catch {}
  }

  /** Critically damped spring from the current spot and velocity to target, then onDone. */
  springTo(target, velocity, onDone = null) {
    const b = this.bounds()
    if (reduceMotion()) {
      this.spring = null
      this.move(target.x, target.y)
      if (onDone) onDone()
      return
    }
    this.spring = { x: b.x, y: b.y, vx: velocity.x, vy: velocity.y, target, onDone }
    this.tick()
  }

  stepSpring(dtMs) {
    const s = this.spring
    const omega = (2 * Math.PI) / (SPRING_RESPONSE * this.pace)
    let dt = Math.min(dtMs / 1000, 0.05)
    while (dt > 0) {
      const h = Math.min(dt, 1 / 480)
      for (const [k, v, t] of [
        ["x", "vx", s.target.x],
        ["y", "vy", s.target.y],
      ]) {
        const accel = -omega * omega * (s[k] - t) - 2 * omega * s[v]
        s[v] += accel * h
        s[k] += s[v] * h
      }
      dt -= h
    }
    const done =
      Math.abs(s.x - s.target.x) < 0.5 &&
      Math.abs(s.y - s.target.y) < 0.5 &&
      Math.hypot(s.vx, s.vy) < 20
    if (done) {
      this.move(s.target.x, s.target.y)
      this.spring = null
      if (s.onDone) s.onDone()
    } else this.move(s.x, s.y)
  }

  // ── Docked at the notch ───────────────────────────────────────────────
  //
  // Docked, the window hangs from the top of the screen around the notch,
  // shaped like it, over a heavy blur instead of its glass. Going in, its
  // shape (a CSS clip, styles.css, and the blur's mask, glass.node's shape())
  // turns black and shrinks to just the notch, where it can't be seen;
  // coming out, the reverse. The window itself never moves or resizes. In
  // the notch it's see-through and lets clicks through, so the cursor is
  // watched from here instead.

  /** The notch on b's screen, or null when it has none (or glass.node can't tell). */
  notchRect(b) {
    if (!this.native || !this.native.notches) return null
    const d = screen.getDisplayMatching(b).bounds
    try {
      return this.native.notches().find((n) => inside({ x: n.x, y: n.y }, d)) || null
    } catch {
      return null
    }
  }

  /** Where a window of b's size docks: centred on the notch, from just above the top of the screen. */
  dockedBounds(b, rect) {
    return { ...b, x: Math.round(rect.x + rect.width / 2 - b.width / 2), y: rect.y - LIFT }
  }

  /** Up into the menu bar, over it. */
  raise() {
    if (this.native && this.native.allowAboveMenuBar)
      this.native.allowAboveMenuBar(this.window.getNativeWindowHandle())
    this.window.setAlwaysOnTop(true, "status")
  }

  /**
   * Docks the window at the notch: out while the cursor is on it or on the
   * notch, or for peekMs, and otherwise morphed into the notch.
   */
  dock(peekMs, startIn = false) {
    if (!this.alive() || !this.state.notched) return
    const rect = this.notchRect(this.state.bounds)
    if (!rect) return this.undock()
    if (this.notch) this.clearNotch()
    this.raise()
    const now = Date.now()
    this.notch = {
      rect,
      open: !startIn,
      until: now + peekMs,
      over: now,
      timer: null,
      poll: setInterval(() => this.pollNotch(), NOTCH_POLL_MS),
    }
    this.applyGlass()
    if (startIn) this.window.setIgnoreMouseEvents(true)
    this.shapeNotch(this.blackMenuBar())
    this.pollNotch()
  }

  /**
   * Puts the docked look back on the page: Obsidian sets the page's classes
   * as it builds it (after the window docked), and that takes ours away.
   */
  refreshNotch() {
    const n = this.notch
    if (!n || !this.alive()) return
    this.shapeNotch(n.blend)
  }

  /**
   * The shapes out (the window's size) and in (the notch's), with the same
   * segments so CSS can morph one into the other (styles.css); the blur
   * (glass.node's shape()) follows them, in step. Under a black menu bar
   * (Rooibos's), both hang from the bar's bottom edge instead of the top of
   * the screen, so the window grows out of the bar: in, it's just the notch,
   * hidden in the bar; out, its shoulders curve out below the bar.
   */
  shapeNotch(blend, spring = null) {
    const n = this.notch
    const rect = n.rect
    const at = this.state.bounds
    const left = rect.x - at.x
    n.blend = blend
    const drop = blend ? rect.height : 0
    Object.assign(n, notchShapes(at, rect, drop))
    // The bar sliding: on its spring, from when it started, so the two move as one.
    this.shapeGlass(n.open ? n.out : n.into, 0, OUT_CURVE, {
      content: n.open ? 1 : 0,
      ...(spring && !reduceMotion() ? spring : {}),
    })
    const out = hangingPath(n.out)
    const into = hangingPath(n.into)
    // Just round the notch: an agent finishing lights it while the window's in (styles.css).
    const ring = hangingPath({ left: left - NOTCH_RING, right: left + rect.width + NOTCH_RING, bottom: LIFT + rect.height + NOTCH_RING, shoulder: NOTCH_SHOULDER + NOTCH_RING, radius: NOTCH_RADIUS + NOTCH_RING })
    this.renderNotch(`const h = document.documentElement.style
      h.setProperty("--muta-lift", "${LIFT}px")
      h.setProperty("--muta-shoulder", "${SHOULDER}px")
      h.setProperty("--muta-notch-width", "${rect.width}px")
      h.setProperty("--muta-notch-height", "${rect.height}px")
      h.setProperty("--muta-shape-out", ${JSON.stringify(`path("${out}")`)})
      h.setProperty("--muta-shape-in", ${JSON.stringify(`path("${into}")`)})
      h.setProperty("--muta-shape-ring", ${JSON.stringify(`path("${ring}")`)})
      // glass.node draws the tint under the blur's own mask (styles.css then draws none).
      b.classList.toggle("has-native-tint", ${this.nativeTint()})
      // Dark in either theme (main.js keeps it so while docked).
      b.classList.add("is-docked")
      b.classList.toggle("is-notched", ${!n.open})`)
  }

  /** Whether glass.node draws the docked tint itself (an older one leaves it to styles.css). */
  nativeTint() {
    return !!(this.native && this.native.blackMenuBarsChange)
  }

  /** Whether Rooibos's black menu bar is showing on the docked screen (glass.node hears it from Rooibos). */
  blackMenuBar() {
    if (!this.native || !this.native.blackMenuBars || !this.notch) return false
    try {
      const id = screen.getDisplayMatching(this.notch.rect).id
      return this.native.blackMenuBars().includes(id)
    } catch {
      return false
    }
  }

  clearNotch() {
    clearInterval(this.notch.poll)
    clearTimeout(this.notch.timer)
    this.notch = null
  }

  /** Leaves the notch: an ordinary window again. */
  undock() {
    this.landing = false
    const was = this.notch
    if (was) this.clearNotch()
    this.state.notched = false
    if (!was || !this.alive()) return
    this.window.setAlwaysOnTop(true, "floating")
    this.window.setIgnoreMouseEvents(false)
    this.window.setHasShadow(true)
    this.applyGlass()
    // Back in Obsidian's theme (main.js).
    this.renderNotch(`b.classList.remove("is-docked", "is-notched")`)
  }

  /** A link was hovered: a docked window comes out to show it. */
  peek() {
    if (!this.notch) return
    this.notch.until = Date.now() + PEEK_MS
    this.pollNotch()
  }

  pollNotch() {
    const n = this.notch
    if (!n || !this.alive() || this.drag || this.swipe || this.spring || this.landing) return
    this.holdAtNotch()
    // Rooibos's bar showed or slid away: hang from its edge, or the screen's.
    const blend = this.blackMenuBar()
    if (blend !== n.blend) {
      const change = this.native.blackMenuBarsChange ? this.native.blackMenuBarsChange() : null
      this.shapeNotch(blend, change && change.response ? { springResponse: change.response, springBegin: change.at } : null)
    }
    const now = Date.now()
    const c = screen.getCursorScreenPoint()
    // Out, the whole window counts; in, the notch and a little around it.
    // A menu opened from it (More options, Muta's) holds it out until it closes.
    const over = n.open ? inside(c, this.bounds()) || this.overMenu(c) || nativeMenuOpen(this.window.id) : inside(c, n.rect, 4)
    if (over) n.over = now
    const open = over || now < n.until || (n.open && now - n.over < LEAVE_MS)
    if (open === n.open) return
    // The cursor arriving on the notch taps the trackpad, as Boring Notch's does.
    if (open && over && this.native && this.native.haptic) this.native.haptic()
    n.open = open
    clearTimeout(n.timer)
    const still = reduceMotion()
    if (open) {
      // Grows out of the notch, blurred from the start: the blur grows with
      // the shape (styles.css's timing), black turning to the Siri tint.
      this.window.setIgnoreMouseEvents(false)
      this.shapeGlass(n.out, still ? 0 : this.secs(EXPAND_MS), OUT_CURVE, { blackSeconds: still ? 0 : this.secs(BLACK_OUT_MS), content: 1 })
      this.fadeGlass(1, still ? 0 : this.secs(GLASS_FADE_MS))
      this.renderNotch(`b.classList.remove("is-notched")`)
    } else {
      // Shrinks into the notch, the blur with it, turning black; the blur
      // goes once it's in.
      this.window.setIgnoreMouseEvents(true)
      // The page fades out natively, with the shape, so none of it is left past its edge.
      this.shapeGlass(n.into, still ? 0 : this.secs(SHRINK_MS), IN_CURVE, {
        blackSeconds: still ? 0 : this.secs(BLACK_IN_MS),
        content: 0,
        contentSeconds: still ? 0 : this.secs(CONTENT_OUT_MS),
      })
      // The blur goes once it's in, unless glass.node draws the tint: then the
      // black notch is drawn there too, and stays.
      if (!this.nativeTint())
        n.timer = setTimeout(() => {
          if (this.notch === n && !n.open) this.fadeGlass(0, 0)
        }, still ? 0 : SHRINK_MS * this.pace)
      // It gets no mouseleave once it lets clicks through, so its bars close here.
      this.closeMenu(true)
      this.renderNotch(`b.classList.add("is-notched")
        b.classList.remove("is-armed", "is-near-top", "is-near-bottom", "is-near-right", "is-switcher-open", "is-rail-open")`)
    }
  }

  /** The glass to use: docked at the notch, a heavy pure blur in the notch's shape, like Siri's. */
  glassNow() {
    // Tucked, shaped to its corner, with no shadow (the window's would show round all of it).
    if (!this.notch) return this.tuck && this.glass ? { ...this.glass, shaped: true } : this.glass
    // Docked, always blurred (even with Glass off), or the page can't be read.
    return {
      alpha: 1,
      ...(this.glass || {}),
      // It grows out of the black notch, so it's dark in either theme.
      dark: true,
      blur: true,
      material: DOCKED_MATERIAL,
      blurRadius: DOCKED_BLUR,
      pure: true,
      radius: SHOULDER + 2,
      shoulders: SHOULDER,
      lift: LIFT,
    }
  }

  /** Puts the glass back, fully shown, in the look for where the window is. */
  applyGlass() {
    if (!this.native || !this.alive()) return
    const handle = this.window.getNativeWindowHandle()
    const glass = this.glassNow()
    if (glass) this.native.apply(handle, glass)
    else this.native.remove(handle)
  }

  /** Fades the glass to alpha over seconds (glass.node), or takes it away and puts it back. */
  fadeGlass(alpha, seconds) {
    const glass = this.glassNow()
    if (!this.native || !glass) return
    const handle = this.window.getNativeWindowHandle()
    const full = glass.alpha == null ? 1 : glass.alpha
    // An older glass.node, or no glass to fade: taken away and put back.
    if (this.native.fade && this.native.fade(handle, alpha * full, seconds)) return
    if (alpha) this.applyGlass()
    else this.native.remove(handle)
  }

  /** Morphs the blur to a hanging shape over seconds, along curve (glass.node). */
  shapeGlass(shape, seconds, curve = OUT_CURVE, extra = {}) {
    if (!this.native || !this.native.shape || !this.alive()) return
    const [x1, y1, x2, y2] = curve
    const n = this.notch
    // The tint (glass.node's, under the blur's mask): solid black to just below
    // the notch, and all black while in it.
    const tint = n && this.nativeTint() ? { tintSolid: LIFT + n.rect.height + TINT_SOLID_PAST, black: n.open ? 0 : 1 } : {}
    try {
      this.native.shape(this.window.getNativeWindowHandle(), { ...shape, ...tint, x1, y1, x2, y2, ...extra }, seconds)
    } catch {}
  }

  // ── The bottom bar's menu: its own small window, over the preview ─────

  /** The menu's window, made the first time it's needed: see-through, a child of the preview, never focused. */
  menuWindow() {
    if (this.menu && !this.menu.isDestroyed()) return this.menu
    const win = new BrowserWindow({
      parent: this.window,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      acceptFirstMouse: true,
      // Not macOS's own rounded window corners, which clipped the menu's border at its corners.
      roundedCorners: false,
      backgroundColor: "#00000000",
      webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
    })
    win.setAlwaysOnTop(true, "pop-up-menu")
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    if (this.native) this.native.preventActivation(win.getNativeWindowHandle())
    this.menuLoaded = new Promise((resolve) => win.webContents.once("did-finish-load", resolve))
    win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(MENU_PAGE))
    win.webContents.on("ipc-message", (event, channel, what, arg) => {
      if (channel === "muta-menu") this.onMenu(what, arg)
    })
    this.menu = win
    return win
  }

  /**
   * Opens the bottom bar's menu: it grows out of the bar's name button
   * (button: its box on the page) to its full size, centred on the button,
   * so it straddles the window's bottom edge (kept on the screen). data:
   * { items: [{ group, name, depth, current }], name, font, dark, darkness, reduceMotion }.
   */
  async openMenu(data) {
    if (!this.alive()) return
    // Each open or close is numbered: a close while this one is still loading cancels it.
    const ask = (this.menuAsks = (this.menuAsks || 0) + 1)
    this.menuPending = true
    const win = this.menuWindow()
    await this.menuLoaded
    if (ask !== this.menuAsks || !this.alive() || win.isDestroyed()) return
    clearTimeout(this.menuTimer)
    clearTimeout(this.menuLeave)
    const b = this.window.getBounds()
    const { x, y, width, height, from } = menuBounds(
      b,
      data.button,
      this.window.webContents.getZoomFactor() || 1,
      screen.getDisplayMatching(b).workArea
    )
    const ms = data.reduceMotion ? 0 : MENU.open.ms * this.pace
    this.menuOpen = { from, dark: data.dark }
    win.setIgnoreMouseEvents(false)
    win.setBounds({ x, y, width, height })
    const page = { ...data, from, width, height, radius: MENU.radius }
    await win.webContents.executeJavaScript(`mutaMenu.prepare(${JSON.stringify(page)})`).catch(() => {})
    if (ask !== this.menuAsks || !this.menuOpen || win.isDestroyed()) return
    this.menuPending = false
    win.showInactive()
    this.menuPanel(true, { width, height }, from, ms, MENU.open.curve)
    win.webContents.executeJavaScript(`mutaMenu.grow(${ms}, ${JSON.stringify(MENU.open.curve)})`).catch(() => {})
  }

  /** Shrinks the menu back into its button (at once with now) and puts it away. */
  closeMenu(now = false) {
    clearTimeout(this.menuLeave)
    this.menuAsks = (this.menuAsks || 0) + 1
    const open = this.menuOpen
    const win = this.menu
    if (!open || !win || win.isDestroyed()) {
      // Still loading: it won't open now; the page lets its bottom bar go.
      if (this.menuPending) this.renderNotch(`if (window.mutaMenuClosed) window.mutaMenuClosed(0)`)
      this.menuPending = false
      return
    }
    this.menuOpen = null
    const ms = now || reduceMotion() ? 0 : MENU.close.ms * this.pace
    win.setIgnoreMouseEvents(true)
    this.menuPanel(false, null, open.from, ms, MENU.close.curve, open.dark)
    win.webContents.executeJavaScript(`mutaMenu.shrink(${ms}, ${JSON.stringify(MENU.close.curve)})`).catch(() => {})
    clearTimeout(this.menuTimer)
    this.menuTimer = setTimeout(() => {
      if (!this.menuOpen && !win.isDestroyed()) win.hide()
    }, ms + 60)
    // The page keeps the bottom bar open until it's back in.
    this.renderNotch(`if (window.mutaMenuClosed) window.mutaMenuClosed(${ms})`)
  }

  /** The material behind the menu (glass.node's panel()), grown to size, or shrunk back into from. */
  menuPanel(show, size, from, ms, curve, dark = this.menuOpen && this.menuOpen.dark) {
    const win = this.menu
    if (!this.native || !this.native.panel || !win || win.isDestroyed()) return
    const [x1, y1, x2, y2] = curve
    try {
      this.native.panel(win.getNativeWindowHandle(), {
        show,
        x: 0,
        y: 0,
        width: size ? size.width : from.width,
        height: size ? size.height : from.height,
        radius: MENU.radius,
        fromX: from.x,
        fromY: from.y,
        fromWidth: from.width,
        fromHeight: from.height,
        fromRadius: from.r,
        seconds: ms / 1000,
        x1,
        y1,
        x2,
        y2,
        dark: dark !== false,
        // Liquid Glass, like the window's own, clear, lightly tinted; round corners like the page's border.
        glass: true,
        clear: true,
        tint: 0.18,
        circular: true,
      })
    } catch {}
  }

  /** What the menu's page says: a pick, or the cursor leaving it (it closes a moment later) or coming back. */
  onMenu(what, arg) {
    if (what === "pick") {
      this.closeMenu()
      // Docked, a pick low in the list leaves the cursor below the window:
      // it stays out a moment (as for a hovered link) to show the page picked.
      this.peek()
      this.renderNotch(`if (window.mutaMenuPick) window.mutaMenuPick(${Number(arg)})`)
    } else if (what === "leave") {
      clearTimeout(this.menuLeave)
      this.menuLeave = setTimeout(() => this.closeMenu(), MENU.leaveMs)
    } else if (what === "enter") clearTimeout(this.menuLeave)
  }

  /** Whether the menu is open with point c over it. */
  overMenu(c) {
    return !!(this.menuOpen && this.menu && !this.menu.isDestroyed() && inside(c, this.menu.getBounds()))
  }

  /** Runs a little script on the page's body, b (styles.css draws the rest). */
  renderNotch(script) {
    if (!this.alive()) return
    this.window.webContents
      .executeJavaScript(`(() => { const b = document.body; ${script} })()`)
      .catch(() => {})
  }

  // ── The clock: follows a drag and runs the spring ─────────────────────

  tick() {
    if (this.timer) return
    let last = performance.now()
    const run = () => {
      const now = performance.now()
      const dt = now - last
      last = now
      if (!this.alive()) return this.stopClock()
      try {
        if (this.drag) this.followDrag(now)
        else if (this.spring) this.stepSpring(dt)
      } catch (error) {
        // A failed step mustn't leave the clock looking alive but stopped,
        // or nothing would move again.
        console.error("Muta: a step of the window's movement failed", error)
        if (this.drag) this.setMoving(false)
        this.spring = null
        this.drag = null
        this.landing = false
      }
      if (this.drag || this.spring) this.timer = setTimeout(run, TICK_MS)
      else this.stopClock()
    }
    this.timer = setTimeout(run, TICK_MS)
  }

  stopClock() {
    clearTimeout(this.timer)
    this.timer = null
  }

  // ── Dragging: the page reports press and release, the cursor is followed here ──

  dragStart() {
    if (!this.alive()) return
    this.landing = false
    if (this.notch && !this.notch.open) return // the notch itself doesn't drag
    if (this.tuck && this.morphTimer) return // still going into its corner
    if (this.notch) this.undock()
    this.spring = null
    this.swipe = null
    const c = screen.getCursorScreenPoint()
    const b = this.bounds()
    this.drag = {
      ox: c.x - b.x,
      oy: c.y - b.y,
      ceiling: b.y,
      ceilingX: b.x,
      tracker: new Tracker(),
      tucked: this.state.tucked,
      startX: c.x,
      startY: c.y,
    }
    this.drag.tracker.add(b.x, b.y, performance.now())
    this.setMoving(true)
    this.tick()
  }

  /** Keeps where a tucked handle was slid to. */
  /** A drag or swipe on a tucked window that didn't pull it out: it's back flush in its corner. */
  settleTuck() {
    if (!this.tuck || !this.alive()) return
    const at = tuckedBounds({ ...this.bounds(), ...(this.state.bounds || {}) }, this.tuck.side)
    const b = this.bounds()
    if (b.x !== at.x || b.y !== at.y) this.move(at.x, at.y)
  }

  followDrag(now) {
    const c = screen.getCursorScreenPoint()
    if (this.drag.tucked) {
      // Pulled away from its corner, any way, it comes out.
      const pull = Math.hypot(c.x - this.drag.startX, c.y - this.drag.startY)
      if (pull > PULL_OUT) {
        // Pulled out: it grows back and carries on as an ordinary drag, the
        // window following the cursor from here, thrown to its spot on release.
        const b = this.bounds()
        this.drag.tucked = null
        this.drag.ox = c.x - b.x
        this.drag.oy = c.y - b.y
        this.drag.tracker = new Tracker()
        this.drag.tracker.add(b.x, b.y, now)
        this.state = { ...this.state, tucked: null }
        this.tuckOut(null)
        this.settled()
      }
      return
    }
    const raw = { x: c.x - this.drag.ox, y: c.y - this.drag.oy }
    this.drag.tracker.add(raw.x, raw.y, now)
    const { x, y } = this.limit(raw.x, raw.y, this.drag)
    if (y >= workArea(this.bounds()).y) this.drag.ceiling = Infinity
    const b = this.bounds()
    if (Math.round(x) !== b.x || Math.round(y) !== b.y) this.move(x, y)
  }

  dragEnd() {
    if (!this.drag) return
    if (this.drag.tucked) {
      this.drag = null
      this.setMoving(false)
      return this.settleTuck()
    }
    this.followDrag(performance.now())
    const v = this.drag.tracker.velocity()
    this.drag = null
    this.setMoving(false)
    this.fling(v)
  }

  // ── Swiping, from pip-helper's trackpad events ────────────────────────

  /** The next native menu pops up over this window (patchMenuPopup). */
  menuFromPreview() {
    if (!this.alive()) return
    global.__mutaMenuTarget = { windowId: this.window.id, at: Date.now() }
  }

  /** Liquid Glass behind the page (glass.node's options), or none (null). */
  setGlass(options) {
    this.glass = options
    if (!this.native || !this.alive()) return
    if (this.notch && !this.notch.open) return // faded back in as it comes out
    if (this.tuck) return // put back as it comes out of its corner
    this.applyGlass()
  }

  /** Swipes move the window while the trackpad helper runs. */
  /** Settings → Animation speed: every animation's length is multiplied by pace. */
  setPace(pace) {
    this.pace = pace || 1
  }

  /** An animation's length in seconds, at the window's pace. */
  secs(ms) {
    return (ms * this.pace) / 1000
  }

  setSwipes(on) {
    if (on && !this.helper) this.startHelper(path.join(this.dir, "pip-helper"))
    if (!on && this.helper) {
      try {
        this.helper.stdin.end()
        this.helper.kill()
      } catch {}
      this.helper = null
      this.swipe = null
    }
  }

  startHelper(path) {
    if (!path) return
    try {
      this.helper = spawn(path, [], { stdio: ["pipe", "pipe", "ignore"] })
      this.helper.on("error", () => (this.helper = null))
      this.helper.on("exit", () => (this.helper = null))
      readline
        .createInterface({ input: this.helper.stdout })
        .on("line", (line) => this.onScroll(line))
    } catch {
      this.helper = null
    }
  }

  onScroll(line) {
    if (!this.alive()) return
    const [phase, momentum, x, y, dx, dy, natural, ms] = line.split(" ").map(Number)
    if (momentum) {
      // The page's own momentum starting: tell it, in case its lift was missed.
      if (momentum === BEGAN && this.touchedPage) this.sendPage("momentum")
      return // the window's throw has its own momentum
    }
    this.tellPage(phase, x, y)
    if (phase === BEGAN) return this.swipeBegan(x, y, ms)
    if (!this.swipe) return
    if (phase === CHANGED) this.swipeMoved(dx, dy, natural, ms)
    else if (phase === ENDED || phase === CANCELLED) this.swipeEnded(ms)
  }

  /**
   * Tells the page when fingers touch down on the window and lift again,
   * which its own wheel events can't tell it (the bottom bar's swipes go by
   * them).
   */
  tellPage(phase, x, y) {
    let event = null
    if (phase === BEGAN) {
      const b = this.bounds()
      this.touching = inside({ x, y }, b)
      this.touchedPage = this.touching
      if (this.touching) event = "began"
    } else if ((phase === ENDED || phase === CANCELLED) && this.touching) {
      this.touching = false
      event = "ended"
    }
    if (event) this.sendPage(event)
  }

  sendPage(event) {
    if (this.window.isDestroyed()) return
    this.window.webContents
      .executeJavaScript(`window.mutaGesture && window.mutaGesture("${event}")`)
      .catch(() => {})
  }

  swipeBegan(x, y, ms) {
    this.swipe = null
    if (this.drag) return
    const b = this.bounds()
    // Tucked, only a swipe on its corner counts (the rest of the window is see-through); swiped away, it comes out.
    if (this.tuck) {
      if (this.morphTimer || !inside({ x, y }, this.cornerSquare(this.tuck, CORNER_R + CORNER_REACH))) return
      this.swipe = { tucked: this.tuck.side, pull: 0 }
      return
    }
    if (!inside({ x, y }, b)) return
    // Docked, the bar is the band beside the notch, below the part above the screen.
    const bar = this.notch ? LIFT + this.notch.rect.height : BAR
    if (y >= b.y + bar) return // over the page: it scrolls
    if (this.notch && !this.notch.open) return
    if (this.notch) this.undock()
    this.spring = null
    this.swipe = {
      x: b.x,
      y: b.y,
      ceiling: b.y,
      ceilingX: b.x,
      ox: x - b.x,
      oy: y - b.y,
      fingers: { x: 0, y: 0 },
      tracker: new Tracker(),
    }
    this.swipe.tracker.add(0, 0, ms)
    this.setMoving(true)
  }

  swipeMoved(dx, dy, natural, ms) {
    const s = this.swipe
    if (s.tucked) {
      // Swiped away from its corner, any way, it comes out.
      s.pull += Math.hypot(dx, dy)
      if (s.pull > PULL_OUT) {
        this.swipe = null
        return this.untuck()
      }
      return
    }
    // The window follows the fingers, whichever way scrolling goes.
    const sign = natural ? 1 : -1
    const fx = dx * sign
    const fy = dy * sign
    s.fingers.x += fx
    s.fingers.y += fy
    s.tracker.add(s.fingers.x, s.fingers.y, ms)
    s.x += fx
    s.y += fy
    // The cursor rides along where the window actually is, so a window held
    // at the menu bar doesn't lose it.
    let at = this.limit(s.x, s.y, s)
    if (at.y >= workArea(this.bounds()).y) s.ceiling = Infinity
    // The cursor can't leave the screens, so neither can the window it's
    // riding on: where the cursor would, both stop at the edge.
    const cursor = onScreen({ x: at.x + s.ox, y: at.y + s.oy })
    const held = { x: cursor.x - s.ox, y: cursor.y - s.oy }
    // Held at an edge (or the menu bar), it turns straight back: no
    // overshoot to undo. (Past the bottom it rubber-bands, so that stays.)
    if (held.x !== at.x) s.x = held.x
    if (held.y !== at.y || at.y > s.y) s.y = held.y
    at = held
    this.move(at.x, at.y)
    this.warp(cursor.x, cursor.y)
  }

  swipeEnded(ms) {
    if (this.swipe.tucked) {
      this.swipe = null
      return this.settleTuck()
    }
    // Fingers that rested before lifting throw nothing.
    this.swipe.tracker.add(this.swipe.fingers.x, this.swipe.fingers.y, ms)
    const v = this.swipe.tracker.velocity()
    this.swipe = null
    this.setMoving(false)
    this.fling(v)
  }

  warp(x, y) {
    if (this.helper) this.helper.stdin.write(`w ${Math.round(x)} ${Math.round(y)}\n`)
  }

  /** Keeps the preview's top bar open while it moves (styles.css). */
  setMoving(on) {
    if (!this.window || this.window.isDestroyed()) return
    this.window.webContents
      .executeJavaScript(`document.body.classList.toggle("is-dragging", ${on})`)
      .catch(() => {})
  }

  dispose() {
    clearTimeout(this.menuTimer)
    clearTimeout(this.menuLeave)
    if (this.menu && !this.menu.isDestroyed()) this.menu.destroy()
    this.menu = null
    if (this.notch) this.clearNotch()
    if (this.tuck) clearInterval(this.tuck.poll)
    clearInterval(this.morphTimer)
    clearInterval(this.bulgeTimer)
    clearTimeout(this.tuckDone)
    clearTimeout(this.blackTimer)
    if (this.tuck || this.untucking) this.announceTuck(null)
    this.stopClock()
    this.drag = null
    this.spring = null
    this.swipe = null
    if (this.helper) {
      try {
        this.helper.stdin.end()
        this.helper.kill()
      } catch {}
    }
    this.helper = null
  }
}

/** One preview at a time; a new one (or a plugin reload) replaces the old. */
/**
 * Where the bottom bar's menu goes (screen points): centred on its button
 * (pageButton: its box on the page, in the page's pixels, which are the
 * screen's points times zoom), so it straddles the window's bottom edge,
 * kept within the screen's work area. from: the button's box in the menu's
 * own coordinates, which it grows out of.
 */
function menuBounds(windowBounds, pageButton, zoom, area) {
  const button = {
    x: windowBounds.x + pageButton.x * zoom,
    y: windowBounds.y + pageButton.y * zoom,
    width: pageButton.width * zoom,
    height: pageButton.height * zoom,
  }
  const m = MENU.screenMargin
  const width = Math.min(MENU.width, area.width - 2 * m)
  const height = Math.min(MENU.height, area.height - 2 * m)
  const clamp = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, hi)))
  const x = clamp(button.x + button.width / 2 - width / 2, area.x + m, area.x + area.width - m - width)
  const y = clamp(button.y + button.height / 2 - height / 2, area.y + m, area.y + area.height - m - height)
  const from = { x: button.x - x, y: button.y - y, width: button.width, height: button.height, r: 6 }
  return { x, y, width, height, from }
}
exports.menuBounds = menuBounds
exports.hangingPath = hangingPath
exports.cornerMorph = cornerMorph
exports.notchShapes = notchShapes
exports.LIFT = LIFT
exports.holdForMenu = holdForMenu
exports.nativeMenuOpen = nativeMenuOpen
exports.MENU = MENU
exports.Pip = Pip

exports.create = (options) => {
  if (global.__muta) global.__muta.dispose()
  global.__muta = new Pip(options)
  patchMenuPopup()
  return global.__muta
}

/** Where a new window starts: where it was left, or the bottom-right corner. */
exports.placement = ({ bounds, tucked, size }) => {
  const b = bounds || spot(1, 1, { ...screen.getCursorScreenPoint(), ...size })
  return tucked ? tuckedBounds(b, tucked) : b
}

exports.dispose = () => {
  if (global.__muta) global.__muta.dispose()
  global.__muta = null
  global.__mutaMenuPopup = null
}

/**
 * Obsidian's native menus pop up over its main window, wherever the click
 * was. A menu opened from the preview (it says so just before, through
 * menuFromPreview) pops up over the preview window instead, at the button.
 * Electron's Menu.popup is wrapped once per Obsidian run; the wrapper calls
 * whatever this file last set as global.__mutaMenuPopup, so a reloaded
 * version takes over and a disposed one (null) leaves menus alone.
 */
function patchMenuPopup() {
  global.__mutaMenuPopup = (options, menu) => {
    const target = global.__mutaMenuTarget
    global.__mutaMenuTarget = null
    if (!target || Date.now() - target.at > 500) return options
    const win = BrowserWindow.fromId(target.windowId)
    if (!win || win.isDestroyed()) return options
    if (menu) holdForMenu(target.windowId, menu)
    return { ...(options || {}), window: win }
  }
  // Version 2 passes on the menu, so the window can stay out while it's open.
  // (An earlier wrapper stays inside this one: it asks again, gets no target
  // and leaves the options as they are.)
  if (global.__mutaMenus === 2) return
  global.__mutaMenus = 2
  const { Menu } = require("electron")
  const popup = Menu.prototype.popup
  Menu.prototype.popup = function (options) {
    const redirect = global.__mutaMenuPopup
    return popup.call(this, redirect ? redirect(options, this) : options)
  }
}

/** Notes that menu is open over window windowId, until it closes (nativeMenuOpen()). */
function holdForMenu(windowId, menu) {
  const open = (global.__mutaMenusOpen = global.__mutaMenusOpen || new Map())
  open.set(windowId, (open.get(windowId) || 0) + 1)
  menu.once("menu-will-close", () => {
    const left = (open.get(windowId) || 1) - 1
    if (left > 0) open.set(windowId, left)
    else open.delete(windowId)
  })
}

/** Whether a menu opened from the window windowId is open (a docked window stays out of the notch meanwhile). */
function nativeMenuOpen(windowId) {
  return !!(global.__mutaMenusOpen && global.__mutaMenusOpen.get(windowId))
}
