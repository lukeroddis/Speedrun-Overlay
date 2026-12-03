/**
 * Speedrun Overlay - Track Style & Orientation Unit Tests
 */

(function () {
  "use strict";

  function withCleanTrackStyleEnv(fn) {
    const origStyle = localStorage.getItem("livesplit_track_style");
    const origDensity = localStorage.getItem("livesplit_visible_splits");
    try {
      fn();
    } finally {
      if (origStyle) localStorage.setItem("livesplit_track_style", origStyle);
      else localStorage.removeItem("livesplit_track_style");

      if (origDensity) localStorage.setItem("livesplit_visible_splits", origDensity);
      else localStorage.removeItem("livesplit_visible_splits");

      if (window.LiveSplit && window.LiveSplit.TrackStyle) {
        const engine = window.LiveSplit.TrackStyle.createTrackStyle();
        engine.applyStyle();
      }
    }
  }

  describe("Track Style & Orientation Controller (LiveSplit.TrackStyle)", () => {
    it("exposes LiveSplit.TrackStyle namespace, DEFAULT_TRACK_STYLE, and factory", () => {
      assert(window.LiveSplit, "window.LiveSplit namespace should exist");
      assert(window.LiveSplit.TrackStyle, "window.LiveSplit.TrackStyle should exist");
      assertEqual(typeof window.LiveSplit.TrackStyle.createTrackStyle, "function", "createTrackStyle should be a function");
      assertEqual(typeof window.LiveSplit.TrackStyle.mapOrientationSwitch, "function", "mapOrientationSwitch should be a function");
      assert(window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE, "DEFAULT_TRACK_STYLE exists");
      assertEqual(window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE.nameFontSize, 17, "default nameFontSize is 17");
      assertEqual(window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE.deltaPos, "bottom", "default deltaPos is bottom");
    });

    it("correctly maps orientation position transitions", () => {
      const map = window.LiveSplit.TrackStyle.mapOrientationSwitch;

      // 1. Horizontal (top/bottom) -> Vertical (left/right)
      const res1 = map("horizontal", "vertical", "top", "bottom");
      assertEqual(res1.orientation, "vertical", "target is vertical");
      assertEqual(res1.namePos, "left", "top name maps to left");
      assertEqual(res1.deltaPos, "right", "bottom delta maps to right");

      // 2. Horizontal (bottom/top) -> Vertical (right/right)
      const res2 = map("horizontal", "vertical", "bottom", "top");
      assertEqual(res2.namePos, "right", "bottom name maps to right");
      assertEqual(res2.deltaPos, "right", "top delta maps to right");

      // 3. Vertical (left/right) -> Horizontal (top/top)
      const res3 = map("vertical", "horizontal", "left", "right");
      assertEqual(res3.orientation, "horizontal", "target is horizontal");
      assertEqual(res3.namePos, "top", "left name maps to top");
      assertEqual(res3.deltaPos, "top", "right delta maps to top");

      // 4. Vertical (right/right) -> Horizontal (bottom/top)
      const res4 = map("vertical", "horizontal", "right", "right");
      assertEqual(res4.namePos, "bottom", "right name maps to bottom");
      assertEqual(res4.deltaPos, "top", "right delta maps to top");
    });

    it("loads and saves track style to localStorage", () => {
      withCleanTrackStyleEnv(() => {
        let current = null;
        const engine = window.LiveSplit.TrackStyle.createTrackStyle({
          getCurrentStyle: () => current,
          setCurrentStyle: (s) => { current = s; }
        });

        localStorage.removeItem("livesplit_track_style");
        const loaded = engine.loadSavedStyle();
        assertEqual(loaded.barHeight, 6, "loaded default barHeight is 6");

        loaded.barHeight = 12;
        engine.saveStyle(loaded);
        const reloaded = engine.loadSavedStyle();
        assertEqual(reloaded.barHeight, 12, "reloaded custom barHeight is 12");
      });
    });

    it("resets style to DEFAULT_TRACK_STYLE and calls removeGameLogo", () => {
      withCleanTrackStyleEnv(() => {
        let current = { barHeight: 20 };
        let logoRemoved = false;
        const engine = window.LiveSplit.TrackStyle.createTrackStyle({
          getCurrentStyle: () => current,
          setCurrentStyle: (s) => { current = s; },
          removeGameLogo: () => { logoRemoved = true; }
        });

        const reset = engine.resetStyle();
        assertEqual(reset.barHeight, 6, "reset barHeight is 6");
        assertEqual(current.barHeight, 6, "current barHeight reset");
        assertEqual(logoRemoved, true, "removeGameLogo was called");
      });
    });

    it("a widget reset restores only that widget's keys and keeps the logo", () => {
      withCleanTrackStyleEnv(() => {
        let current = { barHeight: 20, orientation: "vertical", bgOpacity: 10, logoHeight: 99 };
        let logoRemoved = false;
        const engine = window.LiveSplit.TrackStyle.createTrackStyle({
          getCurrentStyle: () => current,
          setCurrentStyle: (s) => { current = s; },
          removeGameLogo: () => { logoRemoved = true; }
        });

        engine.resetStyle(window.LiveSplit.TrackStyle.WIDGET_STYLE_KEYS.track);
        assertEqual([current.barHeight, current.orientation], [6, "horizontal"], "track keys reset");
        assertEqual([current.bgOpacity, current.logoHeight], [10, 99], "backgrounds and logo kept");
        assertEqual(logoRemoved, false);

        current.ghostPinLength = 30;
        engine.resetStyle(window.LiveSplit.TrackStyle.WIDGET_STYLE_KEYS.track);
        assertEqual(current.ghostPinLength, 30, "the track reset leaves the pin style alone");
        engine.resetStyle(window.LiveSplit.TrackStyle.WIDGET_STYLE_KEYS.ghosts);
        assertEqual(current.ghostPinLength, 16, "the ghost pins reset restores it");

        engine.resetStyle(window.LiveSplit.TrackStyle.WIDGET_STYLE_KEYS.title);
        assertEqual(current.logoHeight, 60, "title reset: the logo height");
        assertEqual(logoRemoved, false, "but keeps the logo itself");
      });
    });

    it("a reset that changes the orientation re-docks the track for it", () => {
      withCleanTrackStyleEnv(() => {
        let current = { orientation: "vertical", namePos: "left", deltaPos: "right" };
        const layout = { track: { docked: "left", x: 0, y: 0 } };
        const applied = [];
        const engine = window.LiveSplit.TrackStyle.createTrackStyle({
          getCurrentStyle: () => current,
          setCurrentStyle: (s) => { current = s; },
          getLayoutState: () => layout,
          applyComponentLayout: (id) => applied.push(id)
        });

        engine.resetStyle(window.LiveSplit.TrackStyle.WIDGET_STYLE_KEYS.track);
        assertEqual(current.orientation, "horizontal");
        assertEqual(layout.track.docked, "bottom", "a left-docked vertical track goes back to the bottom");
        assertEqual(applied, ["track"], "and is laid out again");
      });
    });

    it("handles setVisibleSplits with auto, all, and clamped integers (2..60)", () => {
      withCleanTrackStyleEnv(() => {
        const engine = window.LiveSplit.TrackStyle.createTrackStyle();

        engine.setVisibleSplits("all");
        assertEqual(localStorage.getItem("livesplit_visible_splits"), "all", "saved 'all'");

        engine.setVisibleSplits("auto");
        assertEqual(localStorage.getItem("livesplit_visible_splits"), "auto", "saved 'auto'");

        engine.setVisibleSplits("1");
        assertEqual(localStorage.getItem("livesplit_visible_splits"), "2", "clamped min to 2");

        engine.setVisibleSplits("100");
        assertEqual(localStorage.getItem("livesplit_visible_splits"), "60", "clamped max to 60");

        engine.setVisibleSplits("8");
        assertEqual(localStorage.getItem("livesplit_visible_splits"), "8", "saved integer 8");
      });
    });

    it("switches orientation, docking and resetting scroll positions", () => {
      withCleanTrackStyleEnv(() => {
        let style = { orientation: "horizontal", namePos: "top", deltaPos: "bottom" };
        const layoutState = {
          track: { docked: "bottom", x: 0, y: 990 }
        };
        let fits = 0;

        const engine = window.LiveSplit.TrackStyle.createTrackStyle({
          getCurrentStyle: () => style,
          setCurrentStyle: (s) => { style = s; },
          getLayoutState: () => layoutState,
          fitTrackOnScreen: () => { fits++; }
        });

        engine.setOrientation("vertical");
        assertEqual(style.orientation, "vertical", "style orientation is vertical");
        assertEqual(layoutState.track.docked, "left", "track docked to left");

        const viewport = document.getElementById("track-viewport");
        if (viewport) {
          assertEqual(viewport.scrollLeft, 0, "viewport scrollLeft is 0");
          assertEqual(viewport.scrollTop, 0, "viewport scrollTop is 0");
        }

        engine.setOrientation("horizontal");
        assertEqual(style.orientation, "horizontal", "style orientation is horizontal");
        assertEqual(layoutState.track.docked, "bottom", "track docked to bottom");
        assertEqual(fits, 2, "the track is fitted back on screen after each switch");

        layoutState.track.docked = "top";
        engine.setOrientation("vertical");
        assertEqual(layoutState.track.docked, "left", "a top dock becomes a left dock");
      });
    });
  });
    describe("Track Style: orientation position mapping cases", () => {
      const map = window.LiveSplit.TrackStyle.mapOrientationSwitch;
      const pos = (r) => [r.orientation, r.namePos, r.deltaPos];

      it("maps name/delta positions when switching orientation", () => {
        assertEqual(pos(map("horizontal", "vertical", "top", "top")), ["vertical", "left", "right"]);
        assertEqual(pos(map("horizontal", "vertical", "bottom", "top")), ["vertical", "right", "right"]);
        assertEqual(pos(map("vertical", "horizontal", "left", "right")), ["horizontal", "top", "top"]);
        assertEqual(pos(map("vertical", "horizontal", "right", "right")), ["horizontal", "bottom", "top"]);
        assertEqual(pos(map("vertical", "vertical", "left", "right")), ["vertical", "left", "right"]);
      });

      it("maps the pin side like split names (top <-> left, bottom <-> right) and keeps auto", () => {
        const pin = (from, to, p) => map(from, to, "top", "bottom", p).pinPos;
        assertEqual(pin("horizontal", "vertical", "top"), "left");
        assertEqual(pin("horizontal", "vertical", "bottom"), "right");
        assertEqual(pin("vertical", "horizontal", "left"), "top");
        assertEqual(pin("vertical", "horizontal", "right"), "bottom");
        assertEqual(pin("vertical", "vertical", "right"), "right", "same orientation keeps the side");
        assertEqual(pin("horizontal", "vertical", "auto"), "auto");
        assertEqual(pin("horizontal", "vertical", "sideways"), "auto", "unknown values fall back to auto");
        assertEqual(pin("horizontal", "vertical", undefined), undefined, "callers without a pin side are unaffected");
      });
    });

    describe("Track Style: ghost pin side", () => {
      const resolve = window.LiveSplit.TrackStyle.resolvePinSide;

      it("resolves auto to top, or to the delta side of a vertical track", () => {
        assertEqual(resolve({ orientation: "horizontal", pinPos: "auto" }), "top");
        assertEqual(resolve({ orientation: "horizontal" }), "top", "older styles without pinPos");
        assertEqual(resolve({ orientation: "vertical", pinPos: "auto", deltaPos: "right" }), "right");
        assertEqual(resolve({ orientation: "vertical", pinPos: "auto", deltaPos: "left" }), "left");
        assertEqual(resolve(null), "top");
      });

      it("honours an explicit side valid for the orientation", () => {
        assertEqual(resolve({ orientation: "horizontal", pinPos: "bottom" }), "bottom");
        assertEqual(resolve({ orientation: "vertical", pinPos: "left", deltaPos: "right" }), "left");
        assertEqual(resolve({ orientation: "horizontal", pinPos: "left" }), "top", "a vertical side on a horizontal track falls back");
        assertEqual(resolve({ orientation: "vertical", pinPos: "top", deltaPos: "left" }), "left", "a horizontal side on a vertical track falls back");
      });

      it("caps the pin head at the whole pin, so its size never makes the pin taller", () => {
        const cap = window.LiveSplit.TrackStyle.maxPinHeadSize;
        assertEqual(cap(26, 16), 26, "default head fits");
        assertEqual(cap(44, 16), 42, "whole pin is the length plus the 26px reference head");
        assertEqual(cap(44, 36), 44);
        assertEqual(cap(44, 4), 30, "a short pin allows only a small head");
        assertEqual(cap(44, 0), 44, "a zero-length pin sits on the bar and keeps its size");
      });

      it("applyStyle draws the capped head size", () => {
        const track = document.getElementById("track");
        const origSize = track.style.getPropertyValue("--ghost-pin-size");
        const origLen = track.style.getPropertyValue("--ghost-needle-length");
        const origClass = track.className;
        try {
          const style = Object.assign({}, window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE, { ghostPinLength: 4, ghostPinSize: 44 });
          window.LiveSplit.TrackStyle.createTrackStyle({ getCurrentStyle: () => style }).applyStyle();
          assertEqual(track.style.getPropertyValue("--ghost-pin-size"), "30px");
          assertEqual(style.ghostPinSize, 44, "the saved setting is untouched");
        } finally {
          track.className = origClass;
          track.style.setProperty("--ghost-pin-size", origSize);
          track.style.setProperty("--ghost-needle-length", origLen);
        }
      });

      it("applyStyle repairs name/delta positions left over from the other orientation", () => {
        const track = document.getElementById("track");
        const origClass = track.className;
        try {
          const style = Object.assign({}, window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE, { orientation: "vertical", namePos: "right", deltaPos: "top" });
          window.LiveSplit.TrackStyle.createTrackStyle({ getCurrentStyle: () => style }).applyStyle();
          assertEqual([style.namePos, style.deltaPos], ["right", "right"], "a vertical track gets a left/right delta back");
          assert(track.classList.contains("pos-delta-right") && !track.classList.contains("pos-delta-top"));
        } finally {
          track.className = origClass;
        }
      });

      it("applyStyle sets the pins-<side> and pin-lane classes on the track", () => {
        const track = document.getElementById("track");
        const origClass = track.className;
        try {
          let style = Object.assign({}, window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE, { orientation: "vertical", namePos: "right", deltaPos: "right", pinPos: "left" });
          const engine = window.LiveSplit.TrackStyle.createTrackStyle({ getCurrentStyle: () => style });
          engine.applyStyle();
          assert(track.classList.contains("pins-left"), "explicit left side");
          assert(track.classList.contains("pin-lane"), "the lane is on by default");

          style = Object.assign({}, style, { orientation: "horizontal", namePos: "top", deltaPos: "bottom", pinPos: "bottom", pinLane: false });
          engine.applyStyle();
          assert(track.classList.contains("pins-bottom") && !track.classList.contains("pins-left"), "side class is replaced");
          assert(!track.classList.contains("pin-lane"), "lane switched off");
        } finally {
          track.className = origClass;
        }
      });

      it("applyStyle sets the ghost pin shape and content classes on the track component", () => {
        const host = document.getElementById("hud-comp-track") || document.getElementById("track");
        const origClass = host.className;
        try {
          let style = Object.assign({}, window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE);
          const engine = window.LiveSplit.TrackStyle.createTrackStyle({ getCurrentStyle: () => style });
          engine.applyStyle();
          assert(!host.classList.contains("ghost-pins-round") && !host.classList.contains("ghost-pins-emoji"),
            "square text-label pins by default");

          style = Object.assign({}, style, { pinShape: "round", pinContent: "emoji" });
          engine.applyStyle();
          assert(host.classList.contains("ghost-pins-round"), "round heads");
          assert(host.classList.contains("ghost-pins-emoji"), "emoji heads");
        } finally {
          host.className = origClass;
        }
      });

      it("the ghost pins reset restores the pin shape and content", () => {
        withCleanTrackStyleEnv(() => {
          let current = { pinShape: "round", pinContent: "emoji" };
          const engine = window.LiveSplit.TrackStyle.createTrackStyle({
            getCurrentStyle: () => current,
            setCurrentStyle: (s) => { current = s; }
          });
          engine.resetStyle(window.LiveSplit.TrackStyle.WIDGET_STYLE_KEYS.ghosts);
          assertEqual([current.pinShape, current.pinContent], ["square", "label"]);
        });
      });

      it("applyStyle sets the view-<id> class and hides the split text the view switches off", () => {
        const track = document.getElementById("track");
        const origClass = track.className;
        try {
          let style = Object.assign({}, window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE);
          const engine = window.LiveSplit.TrackStyle.createTrackStyle({ getCurrentStyle: () => style });
          engine.applyStyle();
          assert(track.classList.contains("view-network") && track.dataset.trackView === "network");
          assert(["names", "deltas", "times"].every((part) => !track.classList.contains("hide-split-" + part)));

          style = Object.assign({}, style, { trackView: "minimalist", textAnchor: "segment" });
          engine.applyStyle();
          assert(track.classList.contains("view-minimalist") && !track.classList.contains("view-network"), "one view class");
          assert(["names", "deltas", "times"].every((part) => track.classList.contains("hide-split-" + part)), "Minimalist hides all by default");
          assert(!track.classList.contains("text-on-segment"), "views whose bars are the splits place text themselves");

          style = Object.assign({}, style, { viewText: { minimalist: { names: true, times: true } } });
          engine.applyStyle();
          assert(!track.classList.contains("hide-split-names") && !track.classList.contains("hide-split-times"));
          assert(track.classList.contains("hide-split-deltas"), "unset parts keep the view's default");

          style = Object.assign({}, style, { trackView: "bogus" });
          engine.applyStyle();
          assert(track.classList.contains("view-network"), "unknown views fall back to the default");
        } finally {
          track.className = origClass;
          delete track.dataset.trackView;
        }
      });

      it("setTrackView and setTrackText apply and save the style", () => withCleanTrackStyleEnv(() => {
        const track = document.getElementById("track");
        const origClass = track.className;
        try {
          const style = Object.assign({}, window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE);
          const engine = window.LiveSplit.TrackStyle.createTrackStyle({ getCurrentStyle: () => style });
          engine.setTrackView("minimalist");
          assertEqual(style.trackView, "minimalist");
          assertEqual(JSON.parse(localStorage.getItem(engine.STORAGE_KEY)).trackView, "minimalist");
          engine.setTrackView("bogus");
          assertEqual(style.trackView, "network", "unknown ids store the default view");

          engine.setTrackText("names", false);
          assertEqual(style.viewText, { network: { names: false, deltas: true, times: true } });
          assert(track.classList.contains("hide-split-names"));
          assert(Object.isFrozen(window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE.viewText), "the default map is never written");
        } finally {
          track.className = origClass;
        }
      }));

      it("applyStyle sets text-on-segment only for a horizontal track anchored on the segment", () => {
        const track = document.getElementById("track");
        const origClass = track.className;
        try {
          let style = Object.assign({}, window.LiveSplit.TrackStyle.DEFAULT_TRACK_STYLE);
          const engine = window.LiveSplit.TrackStyle.createTrackStyle({ getCurrentStyle: () => style });
          engine.applyStyle();
          assert(!track.classList.contains("text-on-segment"), "text sits on the node by default");

          style = Object.assign({}, style, { textAnchor: "segment" });
          engine.applyStyle();
          assert(track.classList.contains("text-on-segment"), "horizontal segment anchoring");

          style = Object.assign({}, style, { orientation: "vertical", namePos: "left", deltaPos: "right" });
          engine.applyStyle();
          assert(!track.classList.contains("text-on-segment"), "vertical tracks ignore it");
        } finally {
          track.className = origClass;
        }
      });
    });

})();
