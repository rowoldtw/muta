---
status: done
native: true
area: Tucking
---

A tucked window morphs into a corner of the screen and becomes it; the corner rounds out under the cursor.

> [!use] Using it
> Throw the window past the left or right edge: it flies into the nearer corner on that side (top or bottom) and morphs into it as it goes, like the notch, turning black, so it ends as the screen's rounded corner (Rooibos's, when it's running). At the top it's the corner just under the menu bar. With the cursor on it the trackpad taps, as at the notch, and the corner rounds out (**Peek out of the corner** in settings). Click or swipe it to morph the window back out, or pull it away and it carries on as a drag.

> [!how] How it works
> The window flies into the corner on its landing spring while its shape morphs on a spring of its own (`morph()`), stepped every frame: `cornerMorph()` tightens a rectangle held in the screen's corner from the window's size to the corner's, its far corner turning from round to hollowed out round its point, as the screen's rounded corner is, and `glass.node` draws it (`setCornerShape()`, a mask on the whole window) with black fading in over it and the page fading out. Drawing each frame's shape avoids Core Animation's own morph between paths, which bulges through the middle. Then Rooibos's corner is the corner: told which (`announceTuck()`, a distributed notification, said again when Rooibos asks), it answers that it's drawing it (`tuckDrawn()`) and rounds it out while peeking; without that answer the window draws that one black corner itself, 27pt round, rounding out on a quick spring (`bulge()`). The window sits flush in the corner, all on screen, so switching Spaces never shows it. Clicks on the corner are counted natively (`glass.node`'s `clicks()`, a local event monitor), whatever the hidden page makes of them; the rest of the window lets clicks through except near the corner (`pollTuck()`). Coming out is the morph backwards as the window flies to its spot, its shape held to its own corner; a timer makes sure it ends whole however it came out.
