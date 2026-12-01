---
status: done
native: true
area: Tucking
---

Pull or swipe a tucked corner away, any way, to bring the window back out; a pull carries on as a drag.

> [!use] Using it
> Drag a tucked corner, or two-finger swipe on it, and once it's 40px from where it started the window comes back out. Pulled, it keeps following the cursor as an ordinary drag and is thrown to a spot when you let go; swiped, it grows back out to its corner's spot. A click on the corner brings it out too.

> [!how] How it works
> `pip-main.js` measures the pull from where the drag or swipe started (`followDrag()`, `swipeMoved()`). A pull turns into a drag in place, the window's frame following the cursor from there, so it comes away from the side with its usual spacing. Swipes only count when they start on the corner itself: the rest of the tucked window is see-through, and scrolls there are another app's. A drag or swipe that doesn't get far leaves the window flush in its corner (`settleTuck()`).
