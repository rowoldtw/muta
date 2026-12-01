---
status: done
native: true
area: Tucking
---

A tucked window sits all on screen in its corner, so switching Spaces never pulls it back into view.

> [!how] How it works
> Tucked behind a handle past the side, the window used to sit mostly off screen, and macOS pulls such a window back on as Spaces switch, so it peeked out until it was put back. Now it sits flush in the corner, all of it on screen (`tuckedBounds()`), shaped to the corner ([[Tuck into a corner]]), with nothing past the edge to be pulled back; the rest of it is see-through and lets clicks through. A window restored tucked is put back in its corner once it's shown, as macOS can nudge a window as it first appears.
