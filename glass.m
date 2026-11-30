// Liquid Glass behind an Electron window's page: a Node module (N-API) for
// Electron's main process, which Electron's own vibrancy can't do (its
// materials blur so heavily that nothing behind reads through).
//
//   glass.apply(win.getNativeWindowHandle(), { radius, dark, clear, tint, alpha, blur, material, blurRadius, pure, shoulders, lift })
//
// blurRadius (with blur): how strongly it blurs, past what the material does;
// pure: just that blur, without the material's grey tint.
// shoulders (with blur): shaped like the notch, for a window hanging from the
// top of the screen: concave shoulders this round at the top, under a band
// lift tall that sits above the screen; no shadow.
// dark: the dark look (the default), else the light one. clear: Liquid Glass's clear style (else regular). blur: a plain macOS blur
// (material: an NSVisualEffectMaterial number) instead of glass, always
// drawn as if the window were active. alpha: how strongly it's drawn; below
// 1 the sharp desktop shows through it, for a lighter, see-through look.
//   glass.remove(win.getNativeWindowHandle())
//   glass.preventActivation(win.getNativeWindowHandle())
//   glass.fade(win.getNativeWindowHandle(), alpha, seconds)
//   glass.allowAboveMenuBar(win.getNativeWindowHandle())
//   glass.shape(win.getNativeWindowHandle(), { left, right, bottom, shoulder, radius, lift, drop, x1, y1, x2, y2 }, seconds)
//   glass.notches() → [{ x, y, width, height }], in Electron's screen coordinates
//   glass.blackMenuBars() → the display IDs where Rooibos's black menu bar is
//     showing, as Rooibos announces them (none when it isn't running)
//   glass.blackMenuBarsChange() → { at, response }: when they last changed
//     (CACurrentMediaTime()) and the spring the bar slides on
//   glass.haptic() → a tap on the trackpad (while a finger is on it)
//   glass.announceTuck(displayId, corner, { peek }) → tells Rooibos which corner holds the preview
//   glass.tuckDrawn() → the corner Rooibos is drawing it in, or ""
//   glass.clicks(win.getNativeWindowHandle()) → how many clicks the window has had
// shape()'s tintSolid, black and blackSeconds draw the docked tint under the
// same mask (see setTint()); springResponse and springBegin morph on the
// bar's spring instead of the curve; content (0 or 1) and contentSeconds
// fade the page with it (fadeContent()). With corner, a tucked window in its
// corner (setCornerShape()).
//   glass.panel(win.getNativeWindowHandle(), { show, x, y, width, height, radius,
//               fromX, fromY, fromWidth, fromHeight, fromRadius, seconds, x1, y1, x2, y2, material, dark,
//               glass, clear, tint, circular })
//     A panel of macOS's own material (a menu's, by default; Liquid Glass with
//     glass, clear for its clear style, tint its dark or light tint's alpha;
//     circular: plain round corners, to match the page's) behind the page,
//     over the glass, at the rect (from the page's top left), growing from the
//     from-rect over seconds along the curve; show false shrinks it back into
//     the from-rect and takes it away. The page leaves a hole over it.
//
// Build: clang -bundle -undefined dynamic_lookup -fobjc-arc -framework AppKit
//        glass.m -o glass.node
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

typedef struct napi_env__* napi_env;
typedef struct napi_value__* napi_value;
typedef struct napi_callback_info__* napi_callback_info;
typedef int napi_status;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
extern napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t*, napi_value*, napi_value*, void**);
extern napi_status napi_get_buffer_info(napi_env, napi_value, void**, size_t*);
extern napi_status napi_get_named_property(napi_env, napi_value, const char*, napi_value*);
extern napi_status napi_get_value_double(napi_env, napi_value, double*);
extern napi_status napi_get_value_bool(napi_env, napi_value, bool*);
extern napi_status napi_create_function(napi_env, const char*, size_t, napi_callback, void*, napi_value*);
extern napi_status napi_set_named_property(napi_env, napi_value, const char*, napi_value);
extern napi_status napi_get_boolean(napi_env, bool, napi_value*);
extern napi_status napi_create_array_with_length(napi_env, size_t, napi_value*);
extern napi_status napi_set_element(napi_env, napi_value, uint32_t, napi_value);
extern napi_status napi_create_object(napi_env, napi_value*);
extern napi_status napi_create_double(napi_env, double, napi_value*);
extern napi_status napi_get_value_string_utf8(napi_env, napi_value, char*, size_t, size_t*);

static NSString* const kId = @"muta-glass";
static NSString* const kPanel = @"muta-panel";

static NSView* viewFrom(napi_env env, napi_value buffer) {
  void* data = NULL;
  size_t length = 0;
  if (napi_get_buffer_info(env, buffer, &data, &length) != 0 || length < sizeof(void*)) return nil;
  return (__bridge NSView*)(*(void**)data);
}

static double number(napi_env env, napi_value options, const char* key, double fallback) {
  napi_value v;
  double d;
  if (napi_get_named_property(env, options, key, &v) == 0 && napi_get_value_double(env, v, &d) == 0) return d;
  return fallback;
}

static bool flag(napi_env env, napi_value options, const char* key, bool fallback) {
  napi_value v;
  bool b;
  if (napi_get_named_property(env, options, key, &v) == 0 && napi_get_value_bool(env, v, &b) == 0) return b;
  return fallback;
}

static NSView* existing(NSView* root) {
  for (NSView* v in root.subviews)
    if ([v.identifier isEqualToString:kId]) return v;
  return nil;
}

static napi_value result(napi_env env, bool ok) {
  napi_value r;
  napi_get_boolean(env, ok, &r);
  return r;
}

// The shape of a window hanging from the top of the screen like the notch:
// from the top of the screen, lift down the window (nothing above it, where
// another display may be), straight down drop (a black menu bar's height, or
// 0), concave shoulders of radius s into sides at left and right, down to
// bottom, with corners of radius b. Measured from the window's top left, like pip-main.js's
// hangingPath(), and drawn in a layer of height h (y up).
static CGPathRef hangingPath(CGFloat left, CGFloat right, CGFloat bottom, CGFloat s, CGFloat b, CGFloat lift, CGFloat drop, CGFloat h) {
  const CGFloat k = 0.5523;  // quarter circles as Béziers
  const CGFloat top = lift + drop;
  CGMutablePathRef p = CGPathCreateMutable();
#define P(x, y) (x), h - (y)
  CGPathMoveToPoint(p, NULL, P(left - s, lift));
  CGPathAddLineToPoint(p, NULL, P(right + s, lift));
  CGPathAddLineToPoint(p, NULL, P(right + s, top));
  CGPathAddCurveToPoint(p, NULL, P(right + s - s * k, top), P(right, top + s - s * k), P(right, top + s));
  CGPathAddLineToPoint(p, NULL, P(right, bottom - b));
  CGPathAddCurveToPoint(p, NULL, P(right, bottom - b + b * k), P(right - b + b * k, bottom), P(right - b, bottom));
  CGPathAddLineToPoint(p, NULL, P(left + b, bottom));
  CGPathAddCurveToPoint(p, NULL, P(left + b - b * k, bottom), P(left, bottom - b + b * k), P(left, bottom - b));
  CGPathAddLineToPoint(p, NULL, P(left, top + s));
  CGPathAddCurveToPoint(p, NULL, P(left, top + s - s * k), P(left - s + s * k, top), P(left - s, top));
#undef P
  CGPathCloseSubpath(p);
  return p;
}

static NSString* const kRim = @"muta-rim";

// The glare: a thin light line just inside the shape's edge, like Liquid
// Glass's rim, brightest along the bottom and fading out towards the top,
// where the shape meets the notch and the screen's edge. A gradient seen
// through a stroke of the shape's path (the view's mask keeps its inner half).
static CAShapeLayer* rimLine(CALayer* layer, NSRect bounds) {
  CAGradientLayer* rim = nil;
  for (CALayer* sub in layer.sublayers)
    if ([sub.name isEqualToString:kRim]) rim = (CAGradientLayer*)sub;
  if (!rim) {
    rim = [CAGradientLayer layer];
    rim.name = kRim;
    // Layers here are y up: the bottom of the window is at 0.
    rim.startPoint = CGPointMake(0.5, 0);
    rim.endPoint = CGPointMake(0.5, 1);
    rim.colors = @[
      (__bridge id)[NSColor colorWithWhite:1 alpha:0.16].CGColor,
      (__bridge id)[NSColor colorWithWhite:1 alpha:0.05].CGColor,
      (__bridge id)[NSColor colorWithWhite:1 alpha:0.0].CGColor,
    ];
    rim.locations = @[ @0, @0.45, @0.8 ];
    CAShapeLayer* line = [CAShapeLayer layer];
    line.fillColor = nil;
    line.strokeColor = NSColor.blackColor.CGColor;
    line.lineWidth = 2;  // 1px of it inside the shape
    rim.mask = line;
    [layer addSublayer:rim];
  }
  rim.frame = bounds;
  rim.mask.frame = bounds;
  return (CAShapeLayer*)rim.mask;
}

// The drop's spring, when the shape follows a black menu bar sliding: the
// bar's own (critically damped, this response), started when the bar
// started (a CACurrentMediaTime(), which every app shares), so the two
// move together however late the news arrived. 0: no spring.
typedef struct {
  double response;
  double begin;
} Spring;

static void morphPath(CAShapeLayer* shape, CGPathRef path, double seconds, CAMediaTimingFunction* curve, Spring spring) {
  double late = spring.begin > 0 ? CACurrentMediaTime() - spring.begin : 0;
  if (spring.response > 0 && late < 1) {
    double omega = 2 * M_PI / spring.response;
    CASpringAnimation* morph = [CASpringAnimation animationWithKeyPath:@"path"];
    morph.fromValue = (__bridge id)(shape.presentationLayer ? shape.presentationLayer.path : shape.path);
    morph.toValue = (__bridge id)path;
    morph.mass = 1;
    morph.stiffness = omega * omega;
    morph.damping = 2 * omega;
    morph.initialVelocity = 0;
    morph.duration = morph.settlingDuration;
    if (late > 0) morph.beginTime = [shape convertTime:spring.begin fromLayer:nil];
    morph.fillMode = kCAFillModeBackwards;
    [shape addAnimation:morph forKey:@"path"];
  } else if (seconds > 0) {
    CABasicAnimation* morph = [CABasicAnimation animationWithKeyPath:@"path"];
    morph.fromValue = (__bridge id)(shape.presentationLayer ? shape.presentationLayer.path : shape.path);
    morph.toValue = (__bridge id)path;
    morph.duration = seconds;
    morph.timingFunction = curve;
    [shape addAnimation:morph forKey:@"path"];
  }
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  shape.path = path;
  [CATransaction commit];
}

// The page (every other view in the window: the web page, the panel behind
// it) fades with the shape, on the same clock, so nothing of it is left
// showing past the window's edge as it goes into the notch (in the page, a
// CSS fade starts a frame or more late).
// Only the page's own views: not the glass (nor one fading out after a
// switch) and not the panel, which shows and goes on its own.
static bool isPage(NSView* v) {
  if ([v isKindOfClass:NSVisualEffectView.class] || [v.identifier isEqualToString:kPanel]) return false;
  if (@available(macOS 26.0, *))
    if ([v isKindOfClass:NSGlassEffectView.class]) return false;
  return true;
}

static void fadeContent(NSView* glass, double alpha, double seconds) {
  for (NSView* v in glass.superview.subviews) {
    if (!isPage(v)) continue;
    if (seconds <= 0) {
      v.alphaValue = alpha;
      continue;
    }
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = seconds;
      context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
      v.animator.alphaValue = alpha;
    }];
  }
}

static void showContent(NSView* root) {
  for (NSView* v in root.subviews)
    if (isPage(v)) v.alphaValue = 1;
}

static NSString* const kTint = @"muta-tint";
static NSString* const kBlack = @"muta-black";

static CALayer* named(CALayer* layer, NSString* name) {
  for (CALayer* sub in layer.sublayers)
    if ([sub.name isEqualToString:name]) return sub;
  return nil;
}

// The docked window's tint, drawn here under the blur's own mask so the two
// never come apart (in the page, a CSS clip ran on its own clock): like
// Siri's, solid black down to solid px from the top (just below the notch,
// so it stays hidden), easing into a clearer smoky grey towards the bottom;
// and over it, black (opacity black, 0 or 1, over blackSeconds) while it's
// in the notch. Without tintSolid, none.
static void setTint(napi_env env, napi_value o, CALayer* layer, NSRect bounds, CGFloat scale) {
  double solid = number(env, o, "tintSolid", -1);
  CAGradientLayer* tint = (CAGradientLayer*)named(layer, kTint);
  if (solid < 0) {
    [tint removeFromSuperlayer];
    return;
  }
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  if (!tint) {
    tint = [CAGradientLayer layer];
    tint.name = kTint;
    tint.zPosition = 1000;  // over the backdrop the material makes later
    CALayer* black = [CALayer layer];
    black.name = kBlack;
    black.backgroundColor = NSColor.blackColor.CGColor;
    black.opacity = 0;
    [tint addSublayer:black];
    [layer addSublayer:tint];
  }
  tint.frame = bounds;
  tint.contentsScale = scale;
  named(tint, kBlack).frame = tint.bounds;
  CGFloat h = MAX(bounds.size.height, 1);
  // Layers here are y up: the gradient runs from the top (1) down (0).
  tint.startPoint = CGPointMake(0.5, 1);
  tint.endPoint = CGPointMake(0.5, 0);
  CGColorRef (^black)(CGFloat) = ^(CGFloat a) { return [NSColor colorWithWhite:0 alpha:a].CGColor; };
  if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency) {
    tint.colors = @[ (__bridge id)black(1), (__bridge id)[NSColor colorWithRed:28 / 255.0 green:28 / 255.0 blue:30 / 255.0 alpha:1].CGColor ];
    tint.locations = @[ @0, @0.45 ];
  } else {
    tint.colors = @[ (__bridge id)black(1), (__bridge id)black(1), (__bridge id)black(0.7), (__bridge id)black(0.42),
                     (__bridge id)black(0.2), (__bridge id)black(0.1) ];
    tint.locations = @[ @0, @(MIN(solid / h, 0.4)), @(MIN((solid + 60) / h, 0.41)), @0.42, @0.7, @1 ];
  }
  [CATransaction commit];
  CALayer* cover = named(tint, kBlack);
  float want = number(env, o, "black", 0) > 0.5 ? 1 : 0;
  double seconds = number(env, o, "blackSeconds", 0);
  if (seconds > 0 && cover.opacity != want) {
    CABasicAnimation* fade = [CABasicAnimation animationWithKeyPath:@"opacity"];
    fade.fromValue = @(cover.presentationLayer ? cover.presentationLayer.opacity : cover.opacity);
    fade.toValue = @(want);
    fade.duration = seconds;
    fade.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    [cover addAnimation:fade forKey:@"opacity"];
  }
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  cover.opacity = want;
  [CATransaction commit];
}

// Masks view to the hanging shape, from o's left, right, bottom, shoulder,
// radius, lift and drop, with the tint and the glare along its edge; over
// seconds along the curve (x1, y1, x2, y2) when given, or on the bar's
// spring (springResponse, springBegin).
static void setHangingShape(napi_env env, napi_value o, NSView* view, double seconds) {
  view.wantsLayer = YES;
  CALayer* layer = view.layer;
  NSRect bounds = view.bounds;
  CAShapeLayer* mask = [layer.mask isKindOfClass:CAShapeLayer.class] ? (CAShapeLayer*)layer.mask : nil;
  if (!mask) {
    mask = [CAShapeLayer layer];
    mask.fillColor = NSColor.blackColor.CGColor;
    layer.mask = mask;
  }
  mask.frame = bounds;
  // Drawn at the screen's scale, or the curves are rasterized at 1x and look jagged on a Retina screen.
  CGFloat scale = view.window.backingScaleFactor ?: 2;
  mask.contentsScale = scale;
  CAShapeLayer* rim = rimLine(layer, bounds);
  rim.contentsScale = scale;
  named(layer, kRim).zPosition = 1001;  // the glare over the tint
  setTint(env, o, layer, bounds, scale);
  Spring spring = { number(env, o, "springResponse", 0), number(env, o, "springBegin", 0) };
  CGPathRef path = hangingPath(number(env, o, "left", 0), number(env, o, "right", bounds.size.width),
                               number(env, o, "bottom", bounds.size.height), number(env, o, "shoulder", 0),
                               number(env, o, "radius", 0), number(env, o, "lift", 0),
                               number(env, o, "drop", 0), bounds.size.height);
  CAMediaTimingFunction* curve = [CAMediaTimingFunction functionWithControlPoints:number(env, o, "x1", 0.25)
                                                                                 :number(env, o, "y1", 0.1)
                                                                                 :number(env, o, "x2", 0.25)
                                                                                 :number(env, o, "y2", 1)];
  morphPath(mask, path, seconds, curve, spring);
  morphPath(rim, path, seconds, curve, spring);
  double content = number(env, o, "content", -1);
  if (content >= 0) fadeContent(view, content, number(env, o, "contentSeconds", 0));
  CGPathRelease(path);
}

static NSString* const kCorner = @"muta-corner";
static NSString* const kCornerBlack = @"muta-corner-black";

static void fadeLayer(CALayer* layer, float want, double seconds) {
  if (seconds > 0 && layer.opacity != want) {
    CABasicAnimation* fade = [CABasicAnimation animationWithKeyPath:@"opacity"];
    fade.fromValue = @(layer.presentationLayer ? layer.presentationLayer.opacity : layer.opacity);
    fade.toValue = @(want);
    fade.duration = seconds;
    fade.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
    [layer addAnimation:fade forKey:@"opacity"];
  }
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  layer.opacity = want;
  [CATransaction commit];
}

// Bumped by every fadeWindow(), so a delayed fade asked for earlier (going
// into a corner) can't land after a later one (coming straight back out).
static int fadeGeneration = 0;

// The whole window (its page, and its glass) fades to alpha over seconds,
// after delay.
static void fadeWindow(NSView* root, double alpha, double seconds, double delay) {
  int generation = ++fadeGeneration;
  void (^go)(void) = ^{
    if (generation != fadeGeneration) return;
    for (NSView* v in root.subviews) {
      if ([v.identifier isEqualToString:kPanel]) continue;
      // Liquid Glass doesn't fade with its view: it's hidden once the rest has faded, and shown first.
      bool glass = !isPage(v);
      if (glass && alpha > 0) v.hidden = NO;
      if (seconds <= 0) {
        v.alphaValue = alpha;
        if (glass && alpha <= 0) v.hidden = YES;
        continue;
      }
      [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
        context.duration = seconds;
        context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
        v.animator.alphaValue = alpha;
      } completionHandler:^{
        if (glass && generation == fadeGeneration && v.alphaValue <= 0) v.hidden = YES;
      }];
    }
  };
  if (delay > 0) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)), dispatch_get_main_queue(), go);
  else go();
}

// The shape a tucked window morphs through into its corner: held in the
// screen's corner A (the window sits flush in it; dx, dy point inwards),
// w × h, its corner at A round by a, the two on the screen's edges by e, and
// the one across from A round by f or, f negative, hollowed out round its
// point as the screen's rounded corner is.
static CGPathRef cornerMorphPath(CGPoint A, CGFloat dx, CGFloat dy, CGFloat w, CGFloat h, CGFloat a, CGFloat e, CGFloat f) {
  CGFloat lim = MIN(w, h) / 2;
  a = MIN(MAX(a, 0), lim);
  e = MIN(MAX(e, 0), lim);
  f = MAX(MIN(f, MIN(w, h)), -MIN(w, h));
  CGPoint B = CGPointMake(A.x + dx * w, A.y), C = CGPointMake(A.x + dx * w, A.y + dy * h), D = CGPointMake(A.x, A.y + dy * h);
  CGMutablePathRef m = CGPathCreateMutable();
  CGPathMoveToPoint(m, NULL, A.x + dx * w / 2, A.y);
  CGPathAddArcToPoint(m, NULL, B.x, B.y, C.x, C.y, e);
  if (f >= 0) {
    CGPathAddArcToPoint(m, NULL, C.x, C.y, D.x, D.y, MIN(f, lim));
  } else {
    // Hollowed: a quarter circle about C itself, the short way round.
    CGPathAddLineToPoint(m, NULL, C.x, C.y + dy * f);
    CGPathAddArc(m, NULL, C.x, C.y, -f, atan2(-dy, 0), atan2(0, -dx), dx * dy > 0);
  }
  CGPathAddArcToPoint(m, NULL, D.x, D.y, A.x, A.y, e);
  CGPathAddArcToPoint(m, NULL, A.x, A.y, B.x, B.y, a);
  CGPathCloseSubpath(m);
  return m;
}

// A tucked window, flush in a corner of the screen (cornerRight,
// cornerBottom), masked to:
// - morph (with morphW, morphH, morphA, morphE, morphF): a shape partway
//   into the corner (cornerMorphPath(); pip-main.js steps it every frame);
// - or wedge (with wedgeR): the corner itself, the wedge between the
//   screen's corner and a curve wedgeR round (when Rooibos isn't drawing it);
// - or whole: the whole window; or none of these: nothing (Rooibos's corner
//   is the corner).
// keep leaves the shape as it is. black (0 or 1, over blackSeconds) fades
// black in over it; fade (fadeSeconds, after fadeDelay) fades the window's
// page and glass. clear takes it all away.
static void setCornerShape(napi_env env, napi_value o, NSView* view) {
  view.wantsLayer = YES;
  CALayer* layer = view.layer;
  double fade = number(env, o, "fade", -1);
  if (fade >= 0) fadeWindow(view, fade, number(env, o, "fadeSeconds", 0), number(env, o, "fadeDelay", 0));
  CALayer* black = named(layer, kCornerBlack);
  if (number(env, o, "clear", 0) > 0) {
    if ([layer.mask.name isEqualToString:kCorner]) layer.mask = nil;
    [black removeFromSuperlayer];
    return;
  }
  NSRect bounds = view.bounds;
  CGFloat W = bounds.size.width, H = bounds.size.height;
  bool right = number(env, o, "cornerRight", 0) > 0, bottom = number(env, o, "cornerBottom", 0) > 0;
  // Layers here run y up unless the view is flipped; "bottom" is the screen's bottom either way.
  bool atLayerTop = view.isFlipped ? bottom : !bottom;
  CGPoint A = CGPointMake(right ? W : 0, atLayerTop ? H : 0);
  CGFloat dx = right ? -1 : 1, dy = atLayerTop ? -1 : 1;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  CAShapeLayer* mask = [layer.mask.name isEqualToString:kCorner] ? (CAShapeLayer*)layer.mask : nil;
  if (!mask) {
    mask = [CAShapeLayer layer];
    mask.name = kCorner;
    mask.fillColor = NSColor.blackColor.CGColor;
    layer.mask = mask;
  }
  mask.frame = bounds;
  mask.contentsScale = view.window.backingScaleFactor ?: 2;
  if (number(env, o, "keep", 0) <= 0) {
    CGPathRef path;
    if (number(env, o, "morph", 0) > 0) {
      path = cornerMorphPath(A, dx, dy, MAX(number(env, o, "morphW", W), 1), MAX(number(env, o, "morphH", H), 1),
                             number(env, o, "morphA", 0), number(env, o, "morphE", 0), number(env, o, "morphF", 0));
    } else if (number(env, o, "wedge", 0) > 0) {
      CGFloat R = number(env, o, "wedgeR", 27);
      path = cornerMorphPath(A, dx, dy, R, R, 0, 0, -R);
    } else if (number(env, o, "whole", 0) > 0) {
      path = CGPathCreateWithRect(NSRectToCGRect(bounds), NULL);
    } else {
      path = CGPathCreateMutable();
    }
    mask.path = path;
    CGPathRelease(path);
  }
  double show = number(env, o, "black", -1);
  if (show >= 0 && !black) {
    black = [CALayer layer];
    black.name = kCornerBlack;
    black.backgroundColor = NSColor.blackColor.CGColor;
    black.zPosition = 1000;  // over the page and the glass
    black.opacity = 0;
    [layer addSublayer:black];
  }
  black.frame = bounds;
  [CATransaction commit];
  if (show >= 0) fadeLayer(black, show > 0.5 ? 1 : 0, number(env, o, "blackSeconds", 0));
}

// The preview tells Rooibos which corner it's tucked into (so Rooibos rounds
// it out under the cursor): glass.announceTuck(display, corner), corner
// "top-left" … "bottom-right", or "" when it isn't tucked. Said again when
// Rooibos asks (it starts after the preview, say).
static NSString* const kMutaTuck = @"com.rowoldtw.muta.tuck";
static NSString* const kMutaTuckAsk = @"com.rowoldtw.muta.tuck.ask";
static NSDictionary* lastTuck = nil;
static id tuckAskObserver = nil;

static void postTuck(void) {
  [NSDistributedNotificationCenter.defaultCenter postNotificationName:kMutaTuck object:nil
                                                             userInfo:lastTuck ?: @{ @"corner": @"" }
                                                   deliverImmediately:YES];
}

static NSString* const kRooibosTuckDrawn = @"com.rowoldtw.rooibos.tuck.drawn";
static NSString* tuckDrawnCorner = @"";
static id tuckDrawnObserver = nil;

// glass.announceTuck(display, corner, { peek }): whether it's rounding out under the cursor.
static napi_value announceTuck(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  double display = 0;
  char corner[32] = {0};
  if (argc > 0) napi_get_value_double(env, argv[0], &display);
  if (argc > 1) napi_get_value_string_utf8(env, argv[1], corner, sizeof corner, NULL);
  napi_value o = argc > 2 ? argv[2] : NULL;
  lastTuck = @{
    @"display": @(display),
    @"corner": [NSString stringWithUTF8String:corner],
    @"pid": @(NSProcessInfo.processInfo.processIdentifier),
    @"peek": @(o ? number(env, o, "peek", 0) > 0 : false),
  };
  NSDistributedNotificationCenter* center = NSDistributedNotificationCenter.defaultCenter;
  if (!tuckAskObserver)
    tuckAskObserver = [center addObserverForName:kMutaTuckAsk object:nil queue:NSOperationQueue.mainQueue
                                      usingBlock:^(NSNotification* note) { postTuck(); }];
  if (!tuckDrawnObserver)
    tuckDrawnObserver = [center addObserverForName:kRooibosTuckDrawn object:nil queue:NSOperationQueue.mainQueue
                                        usingBlock:^(NSNotification* note) {
      id c = note.userInfo[@"corner"];
      tuckDrawnCorner = [c isKindOfClass:NSString.class] ? c : @"";
    }];
  if (corner[0] == 0) tuckDrawnCorner = @"";
  postTuck();
  return result(env, true);
}

// The corner Rooibos says it's drawing the tucked preview in ("" for none: the plugin draws its own).
static napi_value tuckDrawn(napi_env env, napi_callback_info info) {
  napi_value r;
  extern napi_status napi_create_string_utf8(napi_env, const char*, size_t, napi_value*);
  napi_create_string_utf8(env, tuckDrawnCorner.UTF8String, (size_t)-1, &r);
  return r;
}

// Clicks on a window, counted (glass.clicks(handle)): a press and release
// that barely moved. A tucked preview's corner untucks on one, whatever the
// page underneath makes of it.
static NSMutableDictionary<NSNumber*, NSNumber*>* clickCounts = nil;
static id clickMonitor = nil;
static NSPoint clickDownAt;

static napi_value clicks(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSWindow* window = argc > 0 ? viewFrom(env, argv[0]).window : nil;
  if (!clickMonitor) {
    clickCounts = [NSMutableDictionary dictionary];
    clickMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp
                                                         handler:^NSEvent*(NSEvent* event) {
      if (event.type == NSEventTypeLeftMouseDown) clickDownAt = NSEvent.mouseLocation;
      else if (event.window && hypot(NSEvent.mouseLocation.x - clickDownAt.x, NSEvent.mouseLocation.y - clickDownAt.y) < 5) {
        NSNumber* key = @(event.window.windowNumber);
        clickCounts[key] = @(clickCounts[key].intValue + 1);
      }
      return event;
    }];
  }
  napi_value r;
  napi_create_double(env, window ? clickCounts[@(window.windowNumber)].intValue : 0, &r);
  return r;
}

// Morphs the blur (or glass) to the hanging shape described by o, over seconds.
static napi_value shape(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSView* view = argc > 0 ? viewFrom(env, argv[0]) : nil;
  // A tucked corner shapes the whole window, glass or not.
  if (argc > 1 && view.window && number(env, argv[1], "corner", 0) > 0) {
    setCornerShape(env, argv[1], view.window.contentView);
    return result(env, true);
  }
  NSView* glass = view.window ? existing(view.window.contentView) : nil;
  if (!glass || argc < 2) return result(env, false);
  double seconds = 0;
  if (argc > 2) napi_get_value_double(env, argv[2], &seconds);
  setHangingShape(env, argv[1], glass, seconds);
  return result(env, true);
}

// macOS's blur materials blur only so much; their backdrop layer's Gaussian
// blur can be turned up (Core Animation's private filters, by key, so
// nothing breaks where they're missing). Returns how many it changed.
// pure: just the blur, without the material's own grey tint and colour
// changes (its other filters, and the layers drawn over the backdrop).
static int setBlurRadius(CALayer* layer, double radius, bool pure) {
  int changed = 0;
  bool backdrop = [NSStringFromClass(layer.class) containsString:@"Backdrop"];
  if (backdrop && layer.filters.count) {
    NSMutableArray* filters = [NSMutableArray array];
    for (id filter in layer.filters) {
      bool blur = false;
      @try {
        NSString* name = [filter valueForKey:@"name"];
        NSString* type = [filter respondsToSelector:NSSelectorFromString(@"type")] ? [filter valueForKey:@"type"] : nil;
        blur = [name isEqual:@"gaussianBlur"] || [type isEqual:@"gaussianBlur"];
        if (blur) {
          [filter setValue:@(radius) forKey:@"inputRadius"];
          changed++;
        }
      } @catch (NSException* e) {
      }
      if (blur || !pure) [filters addObject:filter];
    }
    layer.filters = filters;
  }
  for (CALayer* sub in layer.sublayers) {
    if ([sub.name isEqualToString:kRim] || [sub.name isEqualToString:kTint]) continue;  // the glare and tint, ours
    bool hasBackdrop = [NSStringFromClass(sub.class) containsString:@"Backdrop"] || sub.sublayers.count;
    // The tint and fill layers over the backdrop.
    if (pure && !hasBackdrop) sub.hidden = YES;
    else changed += setBlurRadius(sub, radius, pure);
  }
  return changed;
}

// The backdrop is made once the view is on screen, so it's turned up then,
// and again in case the material redraws it.
static void raiseBlur(NSVisualEffectView* blur, double radius, bool pure) {
  for (NSNumber* delay in @[ @0.05, @0.3, @1.0 ]) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay.doubleValue * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
      if (blur.layer) setBlurRadius(blur.layer, radius, pure);
    });
  }
}

static void styleBlur(napi_env env, napi_value o, NSVisualEffectView* blur, double radius) {
  blur.material = (NSVisualEffectMaterial)number(env, o, "material", NSVisualEffectMaterialHUDWindow);
  blur.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  blur.state = NSVisualEffectStateActive;
  blur.wantsLayer = YES;
  double blurRadius = number(env, o, "blurRadius", 0);
  if (blurRadius > 0) raiseBlur(blur, blurRadius, flag(env, o, "pure", false));
  double shoulders = number(env, o, "shoulders", 0);
  if (shoulders > 0) {
    // Shaped by shape() (pip-main.js); until then, the whole window.
    blur.layer.cornerRadius = 0;
    blur.layer.masksToBounds = NO;
  } else {
    blur.layer.mask = nil;
    [named(blur.layer, kTint) removeFromSuperlayer];
    [named(blur.layer, kRim) removeFromSuperlayer];
    blur.layer.cornerRadius = radius;
    blur.layer.cornerCurve = kCACornerCurveContinuous;
    blur.layer.masksToBounds = YES;
  }
}

API_AVAILABLE(macos(26.0))
static void styleGlass(napi_env env, napi_value o, NSGlassEffectView* glass, double radius) {
  glass.cornerRadius = radius;
  glass.style = (!o || flag(env, o, "clear", true)) ? NSGlassEffectViewStyleClear : NSGlassEffectViewStyleRegular;
  double tint = o ? number(env, o, "tint", 0) : 0;
  CGFloat white = (!o || flag(env, o, "dark", true)) ? 0 : 1;  // a dark tint, or a light one
  glass.tintColor = tint > 0 ? [NSColor colorWithWhite:white alpha:tint] : nil;
}

static napi_value apply(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSView* view = argc > 0 ? viewFrom(env, argv[0]) : nil;
  NSWindow* window = view.window;
  if (!window) return result(env, false);
  NSView* root = window.contentView;
  napi_value o = argc > 1 ? argv[1] : NULL;
  double radius = o ? number(env, o, "radius", 16) : 16;
  bool wantBlur = o && flag(env, o, "blur", false);
  // Hanging from the top (shoulders), it has no shadow, whose edge would outline it.
  // Shaped (a tucked window's strip), the same.
  bool hanging = o && (number(env, o, "shoulders", 0) > 0 || flag(env, o, "shaped", false));
  double alpha = o ? number(env, o, "alpha", 1) : 1;
  NSView* old = existing(root);
  NSView* layerView = nil;
  // The same kind of view already there is changed in place, so it doesn't flash.
  if (wantBlur && [old isKindOfClass:NSVisualEffectView.class]) {
    styleBlur(env, o, (NSVisualEffectView*)old, radius);
    layerView = old;
  } else if (@available(macOS 26.0, *)) {
    if (!wantBlur && [old isKindOfClass:NSGlassEffectView.class]) {
      NSGlassEffectView* glass = (NSGlassEffectView*)old;
      styleGlass(env, o, glass, radius);
      layerView = old;
    }
  }
  if (layerView) {
    layerView.alphaValue = alpha;
    layerView.hidden = NO;  // a tucked window's glass may have been hidden
  } else {
    if (wantBlur) {
      NSVisualEffectView* blur = [[NSVisualEffectView alloc] initWithFrame:root.bounds];
      styleBlur(env, o, blur, radius);
      layerView = blur;
    } else if (@available(macOS 26.0, *)) {
      NSGlassEffectView* glass = [[NSGlassEffectView alloc] initWithFrame:root.bounds];
      styleGlass(env, o, glass, radius);
      layerView = glass;
    } else {
      [old removeFromSuperview];
      return result(env, false);  // Liquid Glass needs macOS 26
    }
    layerView.identifier = kId;
    layerView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    layerView.alphaValue = alpha;
    [root addSubview:layerView positioned:NSWindowBelow relativeTo:nil];
    // Switching kind: the old one fades out over the new one, then goes.
    if (old) {
      old.identifier = nil;
      [old removeFromSuperview];
      [root addSubview:old positioned:NSWindowAbove relativeTo:layerView];
      [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
        context.duration = 0.25;
        old.animator.alphaValue = 0;
      } completionHandler:^{
        [old removeFromSuperview];
      }];
    }
  }
  // Glass adapts to what's behind it, flipping between a light and a dark
  // look as that changes; held to one look (dark, or light for Obsidian's
  // light theme), it stays put.
  NSAppearance* look = [NSAppearance appearanceNamed:(!o || flag(env, o, "dark", true)) ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  layerView.appearance = look;
  window.appearance = look;
  window.opaque = NO;
  window.backgroundColor = NSColor.clearColor;
  window.hasShadow = !hanging;
  if (!hanging) showContent(root);
  [window invalidateShadow];
  return result(env, true);
}

static napi_value removeGlass(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSView* view = argc > 0 ? viewFrom(env, argv[0]) : nil;
  NSView* glass = view.window ? existing(view.window.contentView) : nil;
  if (view.window) showContent(view.window.contentView);
  [glass removeFromSuperview];
  return result(env, glass != nil);
}

// Clicking the window doesn't bring its app forward (like a floating panel),
// through AppKit's private _setPreventsActivation:, when it's there.
static napi_value preventActivation(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSWindow* window = argc > 0 ? viewFrom(env, argv[0]).window : nil;
  SEL sel = NSSelectorFromString(@"_setPreventsActivation:");
  if (!window || ![window respondsToSelector:sel]) return result(env, false);
  void (*set)(id, SEL, BOOL) = (void (*)(id, SEL, BOOL))[window methodForSelector:sel];
  set(window, sel, YES);
  return result(env, true);
}

// Fades the glass to alpha over seconds (Core Animation, so the page
// doesn't redraw for it). False when there's no glass to fade.
static napi_value fade(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSView* view = argc > 0 ? viewFrom(env, argv[0]) : nil;
  NSView* glass = view.window ? existing(view.window.contentView) : nil;
  if (!glass || argc < 3) return result(env, false);
  double alpha = 1, seconds = 0;
  napi_get_value_double(env, argv[1], &alpha);
  napi_get_value_double(env, argv[2], &seconds);
  if (seconds <= 0) {
    glass.alphaValue = alpha;
    return result(env, true);
  }
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = seconds;
    context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    glass.animator.alphaValue = alpha;
  }];
  return result(env, true);
}

// Lets the window be moved up into the menu bar, to the notch: Electron's
// window only skips AppKit's keep-it-below-the-menu-bar rule when it's
// allowed to be larger than the screen.
static napi_value allowAboveMenuBar(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSWindow* window = argc > 0 ? viewFrom(env, argv[0]).window : nil;
  if (!window || ![window respondsToSelector:NSSelectorFromString(@"setEnableLargerThanScreen:")])
    return result(env, false);
  [window setValue:@YES forKey:@"enableLargerThanScreen"];
  return result(env, true);
}

// Bumped by every panel() call, so a panel going away isn't taken away after it's been asked back.
static int panelGeneration = 0;

// A rect from the page's top left (CSS pixels, y down) in root's coordinates (y up).
static NSRect fromTop(NSView* root, double x, double y, double width, double height) {
  return NSMakeRect(x, root.bounds.size.height - y - height, width, height);
}

static void animateRadius(CALayer* layer, double radius, double seconds, CAMediaTimingFunction* curve) {
  if (seconds > 0) {
    CABasicAnimation* round = [CABasicAnimation animationWithKeyPath:@"cornerRadius"];
    round.fromValue = @((layer.presentationLayer ?: layer).cornerRadius);
    round.toValue = @(radius);
    round.duration = seconds;
    round.timingFunction = curve;
    [layer addAnimation:round forKey:@"cornerRadius"];
  }
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  layer.cornerRadius = radius;
  [CATransaction commit];
}

static napi_value panel(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  NSView* view = argc > 0 ? viewFrom(env, argv[0]) : nil;
  NSView* root = view.window.contentView;
  if (!root || argc < 2) return result(env, false);
  napi_value o = argv[1];
  bool show = flag(env, o, "show", true);
  double seconds = number(env, o, "seconds", 0);
  CAMediaTimingFunction* curve = [CAMediaTimingFunction functionWithControlPoints:number(env, o, "x1", 0.32)
                                                                                 :number(env, o, "y1", 0.72)
                                                                                 :number(env, o, "x2", 0)
                                                                                 :number(env, o, "y2", 1)];
  NSRect from = fromTop(root, number(env, o, "fromX", 0), number(env, o, "fromY", 0), number(env, o, "fromWidth", 0),
                        number(env, o, "fromHeight", 0));
  double fromRadius = number(env, o, "fromRadius", 0);
  bool dark = flag(env, o, "dark", true);
  bool wantGlass = false;
  if (@available(macOS 26.0, *)) wantGlass = flag(env, o, "glass", false);
  NSView* p = nil;
  for (NSView* v in root.subviews)
    if ([v.identifier isEqualToString:kPanel]) p = v;
  // The other kind than asked for: made again.
  bool isGlass = false;
  if (@available(macOS 26.0, *)) isGlass = [p isKindOfClass:NSGlassEffectView.class];
  if (p && isGlass != wantGlass) {
    [p removeFromSuperview];
    p = nil;
  }
  int generation = ++panelGeneration;
  if (!p) {
    if (!show) return result(env, false);
    if (@available(macOS 26.0, *)) {
      if (wantGlass) p = [[NSGlassEffectView alloc] initWithFrame:from];
    }
    if (!p) {
      NSVisualEffectView* blur = [[NSVisualEffectView alloc] initWithFrame:from];
      blur.blendingMode = NSVisualEffectBlendingModeBehindWindow;
      blur.state = NSVisualEffectStateActive;
      p = blur;
    }
    p.identifier = kPanel;
    p.wantsLayer = YES;
    p.layer.masksToBounds = YES;
    p.layer.cornerRadius = fromRadius;
    p.alphaValue = 0;
    // Over the window's glass, under the page.
    NSView* glass = existing(root);
    if (glass) [root addSubview:p positioned:NSWindowAbove relativeTo:glass];
    else [root addSubview:p positioned:NSWindowBelow relativeTo:nil];
  }
  p.layer.cornerCurve = flag(env, o, "circular", false) ? kCACornerCurveCircular : kCACornerCurveContinuous;
  if ([p isKindOfClass:NSVisualEffectView.class])
    ((NSVisualEffectView*)p).material = (NSVisualEffectMaterial)number(env, o, "material", NSVisualEffectMaterialMenu);
  if (@available(macOS 26.0, *)) {
    if ([p isKindOfClass:NSGlassEffectView.class]) {
      NSGlassEffectView* g = (NSGlassEffectView*)p;
      g.style = flag(env, o, "clear", true) ? NSGlassEffectViewStyleClear : NSGlassEffectViewStyleRegular;
      double tint = number(env, o, "tint", 0);
      g.tintColor = tint > 0 ? [NSColor colorWithWhite:dark ? 0 : 1 alpha:tint] : nil;
      g.cornerRadius = show ? number(env, o, "radius", 10) : fromRadius;
    }
  }
  p.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  NSRect to = show ? fromTop(root, number(env, o, "x", 0), number(env, o, "y", 0), number(env, o, "width", 0),
                             number(env, o, "height", 0))
                   : from;
  double radius = show ? number(env, o, "radius", 10) : fromRadius;
  animateRadius(p.layer, radius, seconds, curve);
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = seconds;
    context.timingFunction = curve;
    context.allowsImplicitAnimation = YES;
    p.animator.frame = to;
    // Shown at once; going, it fades over the last part of the way.
    if (show) p.alphaValue = 1;
  } completionHandler:^{
    if (show || generation != panelGeneration) return;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = 0.08;
      p.animator.alphaValue = 0;
    } completionHandler:^{
      if (generation == panelGeneration) [p removeFromSuperview];
    }];
  }];
  return result(env, true);
}

static void setNumber(napi_env env, napi_value object, const char* key, double value) {
  napi_value v;
  napi_create_double(env, value, &v);
  napi_set_named_property(env, object, key, v);
}

// The camera notch of each screen that has one, in Electron's coordinates
// (points, y down from the top of the primary screen). It sits centred
// between the menu bar's two unobscured top corners.
static napi_value notches(napi_env env, napi_callback_info info) {
  napi_value list;
  napi_create_array_with_length(env, 0, &list);
  NSArray<NSScreen*>* screens = NSScreen.screens;
  if (!screens.count) return list;
  CGFloat primaryHeight = screens[0].frame.size.height;
  uint32_t i = 0;
  if (@available(macOS 12.0, *)) {
    for (NSScreen* screen in screens) {
      CGFloat height = screen.safeAreaInsets.top;
      NSRect left = screen.auxiliaryTopLeftArea;
      NSRect right = screen.auxiliaryTopRightArea;
      if (height <= 0 || NSIsEmptyRect(left) || NSIsEmptyRect(right)) continue;
      NSRect frame = screen.frame;
      CGFloat width = frame.size.width - left.size.width - right.size.width;
      if (width <= 0) continue;
      napi_value rect;
      napi_create_object(env, &rect);
      setNumber(env, rect, "x", frame.origin.x + (frame.size.width - width) / 2);
      setNumber(env, rect, "y", primaryHeight - (frame.origin.y + frame.size.height));
      setNumber(env, rect, "width", width);
      setNumber(env, rect, "height", height);
      napi_set_element(env, list, i++, rect);
    }
  }
  return list;
}

// Rooibos (a menu bar app) announces which displays its black menu bar is
// showing on, as a distributed notification, whenever that changes and when
// asked. The first call starts listening and asks; until Rooibos answers
// (or when it isn't running), there are none.
static NSString* const kRooibosBar = @"com.rowoldtw.rooibos.menuBar";
static NSString* const kRooibosAsk = @"com.rowoldtw.rooibos.menuBar.ask";
static NSArray<NSNumber*>* blackBars = nil;
static double blackBarsAt = 0;
static double blackBarsResponse = 0;
static id blackBarsObserver = nil;

static napi_value blackMenuBars(napi_env env, napi_callback_info info) {
  if (!blackBarsObserver) {
    NSDistributedNotificationCenter* center = NSDistributedNotificationCenter.defaultCenter;
    blackBarsObserver = [center addObserverForName:kRooibosBar object:nil queue:NSOperationQueue.mainQueue
                                        usingBlock:^(NSNotification* note) {
      id shown = note.userInfo[@"shown"];
      blackBars = [shown isKindOfClass:NSArray.class] ? shown : @[];
      id at = note.userInfo[@"at"], response = note.userInfo[@"response"];
      blackBarsAt = [at isKindOfClass:NSNumber.class] ? [at doubleValue] : CACurrentMediaTime();
      blackBarsResponse = [response isKindOfClass:NSNumber.class] ? [response doubleValue] : 0;
    }];
    [center postNotificationName:kRooibosAsk object:nil userInfo:nil deliverImmediately:YES];
  }
  napi_value list;
  napi_create_array_with_length(env, 0, &list);
  uint32_t i = 0;
  for (id value in blackBars ?: @[]) {
    if (![value isKindOfClass:NSNumber.class]) continue;
    napi_value v;
    napi_create_double(env, [value doubleValue], &v);
    napi_set_element(env, list, i++, v);
  }
  return list;
}

// When the black menu bars last changed (a CACurrentMediaTime()) and the
// spring they slide on: { at, response }, zeros until Rooibos has said.
static napi_value blackMenuBarsChange(napi_env env, napi_callback_info info) {
  napi_value o;
  napi_create_object(env, &o);
  setNumber(env, o, "at", blackBarsAt);
  setNumber(env, o, "response", blackBarsResponse);
  return o;
}

// A light tap on the trackpad, like Boring Notch's when the cursor reaches the
// notch. macOS plays it only while a finger is on a Force Touch trackpad.
static napi_value haptic(napi_env env, napi_callback_info info) {
  [NSHapticFeedbackManager.defaultPerformer performFeedbackPattern:NSHapticFeedbackPatternAlignment
                                                   performanceTime:NSHapticFeedbackPerformanceTimeNow];
  return result(env, true);
}

__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value fn;
  napi_create_function(env, "apply", 5, apply, NULL, &fn);
  napi_set_named_property(env, exports, "apply", fn);
  napi_create_function(env, "remove", 6, removeGlass, NULL, &fn);
  napi_set_named_property(env, exports, "remove", fn);
  napi_create_function(env, "preventActivation", 17, preventActivation, NULL, &fn);
  napi_set_named_property(env, exports, "preventActivation", fn);
  napi_create_function(env, "fade", 4, fade, NULL, &fn);
  napi_set_named_property(env, exports, "fade", fn);
  napi_create_function(env, "allowAboveMenuBar", 17, allowAboveMenuBar, NULL, &fn);
  napi_set_named_property(env, exports, "allowAboveMenuBar", fn);
  napi_create_function(env, "shape", 5, shape, NULL, &fn);
  napi_set_named_property(env, exports, "shape", fn);
  napi_create_function(env, "notches", 7, notches, NULL, &fn);
  napi_set_named_property(env, exports, "notches", fn);
  napi_create_function(env, "panel", 5, panel, NULL, &fn);
  napi_set_named_property(env, exports, "panel", fn);
  napi_create_function(env, "blackMenuBars", 13, blackMenuBars, NULL, &fn);
  napi_set_named_property(env, exports, "blackMenuBars", fn);
  napi_create_function(env, "blackMenuBarsChange", 19, blackMenuBarsChange, NULL, &fn);
  napi_set_named_property(env, exports, "blackMenuBarsChange", fn);
  napi_create_function(env, "announceTuck", 12, announceTuck, NULL, &fn);
  napi_set_named_property(env, exports, "announceTuck", fn);
  napi_create_function(env, "tuckDrawn", 9, tuckDrawn, NULL, &fn);
  napi_set_named_property(env, exports, "tuckDrawn", fn);
  napi_create_function(env, "clicks", 6, clicks, NULL, &fn);
  napi_set_named_property(env, exports, "clicks", fn);
  napi_create_function(env, "haptic", 6, haptic, NULL, &fn);
  napi_set_named_property(env, exports, "haptic", fn);
  return exports;
}
