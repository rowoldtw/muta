---
status: done
native: false
area: Pages
---

Pulling past a page's top or bottom rubber-bands and fades it gradually; a flick stops at the end, as any page's does.

> [!use] Using it
> **Overscroll** in settings.

> [!how] How it works
> Only fingers on the trackpad pull past the end (`attachOverscroll()` in `main.js`). A flick's momentum reaching the end is left alone, so it stops there and the next swipe scrolls natively at once: a bounce off the end swallowed the rest of the momentum and left the next swipe scrolled by hand, which felt sticky.
