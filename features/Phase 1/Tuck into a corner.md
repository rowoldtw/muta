---
status: done
native: true
area: "Moving it"
---

Throw the window past the left or right edge and it morphs into the nearer corner of the screen, becoming that corner.

> [!use] Using it
> Throw the window past a side: it flies into that side's top or bottom corner, whichever is nearer, and morphs into it as it goes, turning black, so it ends as the screen's rounded corner (Rooibos's own, when it's running). At the top it's the corner just under the menu bar. With the cursor on it the trackpad taps, as at the notch, and the corner rounds out (**Peek out of the corner** in settings). Click or swipe the corner to bring the window back out to that corner's spot ([[Pull out of the corner]] for pulling it out).

> [!how] How it works
> The window flies into the corner on its landing spring while its shape morphs on a spring of its own (`morph()`), stepped every frame: `cornerMorph()` tightens a rectangle held in the screen's corner from the window's size to the corner's, its far corner turning from round to hollowed out round its point, as the screen's rounded corner is, and `glass.node` draws it (`setCornerShape()`, a mask on the whole window) with black fading in over it and the page fading out. Drawing each frame's shape avoids Core Animation's own morph between paths, which bulges through the middle. Then Rooibos's corner is the corner: told which (`announceTuck()`, a distributed notification, said again when Rooibos asks), it answers that it's drawing it (`tuckDrawn()`) and rounds it out while peeking. Without that answer, or for a top corner while Rooibos's bar has slid away (its top corners go up with it), the window draws that one black corner itself, 27pt round, rounding out on a quick spring (`bulge()`). Clicks on the corner are counted natively (`glass.node`'s `clicks()`, a local event monitor), whatever the hidden page makes of them; only the corner takes the cursor (`pollTuck()`) or a swipe. Coming out is the morph backwards as the window flies to its spot; a timer makes sure it ends whole however it came out. With an older `glass.node` it just hides there instead. With Reduce motion it goes straight there.
