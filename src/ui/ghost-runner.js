/**
 * src/ui/ghost-runner.js - Live Ghost Runner Engine & Multi-Ghost Markers
 *
 * Owns the active ghost selection (WR / PB / Best / Average / Worst / custom)
 * and renders, every tick:
 * - On-track ghost markers interpolated along the split track
 * - Live race competitor pins (delegated to LiveSplit.RaceTrackMarkers)
 * - Off-screen edge pills with live deltas vs each ghost
 * - The F1 leaderboard refresh
 * Outside a run, refreshIdlePins keeps the track's pin room steady and draws preview pins in
 * Edit Layout Mode.
 *
 * Run state is read through getters injected by overlay.js.
 */

(function () {
  "use strict";

  const STORAGE_KEYS = window.LiveSplit.Storage.KEYS;
  const TrackViews = window.LiveSplit.TrackViews;

  const escapeHtml = (str) => window.LiveSplit.DOMUtils.escapeHtml(str);
  const formatDeltaSeconds = (sec) => window.LiveSplit.Time.formatDeltaSeconds(sec);

  const GHOST_PRESETS = [
    ["off"],
    ["wr"],
    ["pb"],
    ["wr", "pb"],
    ["best"],
    ["wr", "best"],
    ["average"],
    ["worst"]
  ];

  function loadActiveGhostComparisons() {
    const savedMulti = localStorage.getItem(STORAGE_KEYS.ACTIVE_GHOSTS);
    if (savedMulti) {
      try {
        const parsed = JSON.parse(savedMulti);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        if (Array.isArray(parsed) && parsed.length === 0) return ["off"];
      } catch (e) {}
    }
    const single = localStorage.getItem(STORAGE_KEYS.GHOST_COMPARISON) || "off";
    return single === "off" ? ["off"] : [single];
  }

  // The ghosts to bring back when ghosts are switched on again: the current ones, else the last saved
  function loadLastEnabledGhosts(active) {
    const current = active.filter(g => g !== "off");
    if (current.length > 0) return current;
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.LAST_GHOSTS) || "null");
      if (Array.isArray(saved) && saved.length > 0) return saved;
    } catch (e) {}
    return ["pb"];
  }

  /**
   * The run time (seconds) Edit Layout Mode's preview pins are drawn at, when no run is in
   * progress: halfway through the second split on screen, so the pins stand on the visible track.
   * 0 when the comparison has no usable times (nothing to preview).
   * @param {Array<number|null>} comparisonTimes - Cumulative comparison split times (seconds)
   * @param {number} windowStart - First split shown by the sliding track window
   */
  function pinPreviewTime(comparisonTimes, windowStart = 0) {
    const times = Array.isArray(comparisonTimes) ? comparisonTimes : [];
    const first = Math.max(0, Math.min(times.length - 1, (windowStart || 0) + 1));
    for (let i = first; i < times.length; i++) {
      const end = times[i];
      const start = i === 0 ? 0 : times[i - 1];
      if (end > 0 && start >= 0 && start != null && end > start) return (start + end) / 2;
    }
    return 0;
  }

  function clearMarkerOffsets(m) {
    m.style.removeProperty("--ghost-stack-offset");
    m.style.removeProperty("--ghost-splay-x");
    m.style.removeProperty("--ghost-splay-y");
    m.style.removeProperty("--ghost-needle-angle");
    m.style.removeProperty("--ghost-needle-height");
  }

  // Comparison ghosts show their pin label as a chip and their emoji (the track style's
  // pinContent picks which is visible, ghost-markers.css); race competitors their therun.gg avatar
  function edgeIconMarkup(icon, ghostInfo) {
    if (ghostInfo && ghostInfo.label) {
      return `<span class="ghost-edge-label" style="--ghost-color:${escapeHtml(ghostInfo.color || "#94a3b8")};">${escapeHtml(ghostInfo.label)}</span>` +
        `<span class="ghost-edge-emoji ghost-edge-label-emoji">${escapeHtml(icon || "🏎️")}</span>`;
    }
    return window.LiveSplit.DOMUtils.buildAvatarMarkup(icon, "🏎️", {
      imgClass: "ghost-edge-avatar",
      emojiClass: "ghost-edge-emoji"
    });
  }

  function renderEdgePill(el, ghosts, arrow, arrowFirst) {
    if (ghosts.length === 0 || !el) {
      if (el) el.style.display = "none";
      return;
    }
    el.style.display = "flex";
    const side = arrowFirst ? "left" : "right";
    if (ghosts.length === 1) {
      const g = ghosts[0];
      const iconCol = g.ghostInfo.color ? `style="color:${g.ghostInfo.color};"` : "";
      const icon = `<span id="ghost-edge-${side}-icon" ${iconCol}>${edgeIconMarkup(g.ghostInfo.icon, g.ghostInfo)}</span>`;
      const val = `<span id="ghost-edge-${side}-val" style="color:${g.isAhead ? "#22c55e" : "#ef4444"};">${g.deltaStr}</span>`;
      el.innerHTML = arrowFirst
        ? `<span>${arrow}</span> ${icon} ${val}`
        : `${val} ${icon} <span>${arrow}</span>`;
      return;
    }
    const items = ghosts.map(g => {
      const col = g.isAhead ? "#22c55e" : "#ef4444";
      const iconCol = g.ghostInfo.color ? `style="color:${g.ghostInfo.color};"` : "";
      return `<span ${iconCol}>${edgeIconMarkup(g.ghostInfo.icon, g.ghostInfo)}</span> <span style="color:${col}; font-weight:700;">${g.deltaStr}</span>`;
    }).join(" &nbsp;");
    el.innerHTML = arrowFirst
      ? `<span style="opacity:0.7;">${arrow}</span> ${items}`
      : `${items} <span style="opacity:0.7;">${arrow}</span>`;
  }

  /**
   * @param {Object} options
   * @param {Function} options.getSplitsList
   * @param {Function} options.getComparisonTimes - Active comparison cumulative times
   * @param {Function} options.getCurrentIndex
   * @param {Function} options.getLastSplitRecordedSec
   * @param {Function} options.getLastElapsedSec
   * @param {Function} options.getGhostInfo - (ghostId) => { id, name, label, icon, color, times } | null
   * @param {Function} options.getRaceClient
   * @param {Function} [options.getTrackWindowStart] - First split shown by the sliding track window (0 when not windowed)
   */
  function createGhostRunner(options = {}) {
    const {
      getSplitsList = () => [],
      getComparisonTimes = () => [],
      getCurrentIndex = () => -1,
      getLastSplitRecordedSec = () => 0,
      getLastElapsedSec = () => 0,
      getGhostInfo = () => null,
      getRaceClient = () => null,
      getTrackWindowStart = () => 0
    } = options;

    let activeGhostComparisons = loadActiveGhostComparisons();
    let ghostComparison = activeGhostComparisons.filter(g => g !== "off")[0] || "off";
    let lastEnabledGhosts = loadLastEnabledGhosts(activeGhostComparisons);
    let ghostOpacity = parseFloat(localStorage.getItem(STORAGE_KEYS.GHOST_OPACITY) || "85") / 100;
    const nodeThresholdCache = new Map();
    const knownGhostMarkers = new Set();

    function saveActiveGhostComparisons() {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_GHOSTS, JSON.stringify(activeGhostComparisons));
      const primary = activeGhostComparisons.filter(g => g !== "off")[0] || "off";
      ghostComparison = primary;
      localStorage.setItem(STORAGE_KEYS.GHOST_COMPARISON, primary);
      if (primary !== "off") {
        lastEnabledGhosts = activeGhostComparisons.filter(g => g !== "off");
        localStorage.setItem(STORAGE_KEYS.LAST_GHOSTS, JSON.stringify(lastEnabledGhosts));
      }
    }

    function getNodeTextThreshold(nodeEl, isNext = false) {
      if (!nodeEl) return 45;
      const cacheKey = (nodeEl.id || "start") + (isNext ? "_next" : "_prev");
      if (nodeThresholdCache.has(cacheKey)) {
        return nodeThresholdCache.get(cacheKey);
      }

      const track = document.getElementById("track");
      const isAngled = track && track.classList.contains("angled-text");
      const nameEl = nodeEl.querySelector(".split-name");
      const deltaEl = nodeEl.querySelector(".split-delta");
      const nameW = nameEl ? nameEl.offsetWidth : 60;
      const deltaW = deltaEl ? deltaEl.offsetWidth : 50;

      let val = 45;
      if (isAngled) {
        if (!isNext) {
          val = Math.max(45, (nameW * 0.76) + 12);
        } else {
          val = Math.max(45, (deltaW / 2) + 15);
        }
      } else {
        const maxW = Math.max(nameW, deltaW, 50);
        val = (maxW / 2) + 14;
      }

      nodeThresholdCache.set(cacheKey, val);
      return val;
    }

    function getOrCreateGhostMarker(ghostInfo) {
      const markerId = `ghost-marker-${ghostInfo.id}`;
      let marker = document.getElementById(markerId);
      const track = document.getElementById("track");
      if (!track) return null;

      // Comparison ghost heads carry both a text label (WR, PB...) and an emoji; the track style's
      // pinShape / pinContent pick the shape and which one shows. Race entrants keep round avatars
      const icon = ghostInfo.icon || "🏎️";
      const label = ghostInfo.label || window.LiveSplit.GhostMath.ghostLabel(ghostInfo.id, ghostInfo.name);
      const markerClass = `ghost-marker ghost-labelled ghost-theme-${ghostInfo.id}`;
      if (!marker) {
        marker = document.createElement("div");
        marker.id = markerId;
        marker.className = markerClass;
        marker.style.setProperty("--ghost-color", ghostInfo.color || "#94a3b8");
        marker.innerHTML = `
          <div class="ghost-icon-wrap"><span class="ghost-icon ghost-label" data-chars="${label.length}">${escapeHtml(label)}</span><span class="ghost-icon ghost-emoji">${escapeHtml(icon)}</span></div>
          <div class="ghost-needle"></div>
          <div class="racer-tag">${ghostInfo.name ? escapeHtml(ghostInfo.name) : ""}</div>
        `;
        track.appendChild(marker);
      } else {
        if (!track.contains(marker)) {
          track.appendChild(marker);
        }
        marker.className = markerClass;
        marker.style.setProperty("--ghost-color", ghostInfo.color || "#94a3b8");
        const labelSpan = marker.querySelector(".ghost-label");
        if (labelSpan && labelSpan.textContent !== label) {
          labelSpan.textContent = label;
          labelSpan.dataset.chars = String(label.length);
        }
        const emojiSpan = marker.querySelector(".ghost-emoji");
        if (emojiSpan && emojiSpan.textContent !== icon) emojiSpan.textContent = icon;
        let tag = marker.querySelector(".racer-tag");
        if (!tag) {
          tag = document.createElement("div");
          tag.className = "racer-tag";
          marker.appendChild(tag);
        }
        tag.innerText = ghostInfo.name || "";
      }
      knownGhostMarkers.add(marker);
      return marker;
    }

    function refreshLeaderboard() {
      if (typeof window.LiveSplit.Leaderboard?.renderLeaderboard === "function") {
        const rc = getRaceClient();
        const isSim = rc ? (typeof rc.isSimulating === "function" ? rc.isSimulating() : !!rc.isSimulating) : false;
        const isConn = rc ? (typeof rc.isConnected === "function" ? rc.isConnected() : !!rc.isConnected) : false;
        const isEditMode = window.hudLayout && typeof window.hudLayout.isEditMode === "function" ? window.hudLayout.isEditMode() : false;
        window.LiveSplit.Leaderboard.renderLeaderboard(
          rc ? rc.getRankedEntrants() : [],
          isSim,
          isConn,
          isEditMode
        );
      }
    }

    function hideAllGhostMarkers() {
      const staticMarker = document.getElementById("ghost-marker");
      if (staticMarker) {
        staticMarker.style.display = "none";
        clearMarkerOffsets(staticMarker);
        staticMarker.classList.remove("splay-left", "splay-right", "splay-up", "splay-down");
      }
      knownGhostMarkers.forEach((m) => {
        if (m) {
          m.style.display = "none";
          clearMarkerOffsets(m);
          m.classList.remove("splay-left", "splay-right", "splay-up", "splay-down");
        }
      });
    }

    function hideEdgePills() {
      const edgeLeft = document.getElementById("ghost-edge-left");
      const edgeRight = document.getElementById("ghost-edge-right");
      if (edgeLeft) edgeLeft.style.display = "none";
      if (edgeRight) edgeRight.style.display = "none";
    }

    /**
     * Track-space start/end coordinates (and bounding nodes) for a segment,
     * following omitted splits and schematic discontinuities.
     */
    // A segment in the splits the sliding window hides before its start: left of the view, so its
    // pins become left / top edge pills (the "//" break only stands for splits after the window)
    const BEHIND_WINDOW = Object.freeze({ startCoord: -1e6, endCoord: -1e6, prevNode: null, nextNode: null });

    function getSegmentCoords(segIdx, isVertical, nodeStart, splitCount) {
      if (segIdx < getTrackWindowStart()) return BEHIND_WINDOW;
      let startCoord = 0;
      let endCoord = 0;
      let prevNode = null;
      let nextNode = null;

      const offsetStart = isVertical ? "offsetTop" : "offsetLeft";
      const offsetSize = isVertical ? "offsetHeight" : "offsetWidth";

      if (segIdx === 0) {
        prevNode = nodeStart;
        startCoord = nodeStart[offsetStart] + (nodeStart[offsetSize] / 2);
        const item0 = document.getElementById("item-0");
        nextNode = item0;
        endCoord = item0 ? (item0[offsetStart] + (item0[offsetSize] / 2)) : startCoord + (isVertical ? 64 : 220);
        return { startCoord, endCoord, prevNode, nextNode };
      }

      const prevItem = document.getElementById(`item-${segIdx - 1}`);
      const currentItem = document.getElementById(`item-${segIdx}`);
      if (!prevItem || !currentItem) return null;

      if (currentItem.classList.contains("is-omitted")) {
        const finalItem = document.getElementById(`item-${splitCount - 1}`);
        if (!finalItem || !finalItem.classList.contains("has-discontinuity")) return null;
        const disc = isVertical
          ? finalItem.offsetTop - 32
          : finalItem.offsetLeft - (finalItem.offsetWidth / 2);
        return { startCoord: disc, endCoord: disc, prevNode, nextNode };
      }

      prevNode = prevItem;
      nextNode = currentItem;
      endCoord = currentItem[offsetStart] + (currentItem[offsetSize] / 2);
      if (prevItem.classList.contains("is-omitted")) {
        // First visible split after hidden ones: views whose bars are the splits draw its whole
        // bar (one item long), the others a fixed backstep into the hidden part
        const track = currentItem.parentElement;
        const ownsBar = !!track && TrackViews.getTrackView(track.dataset.trackView).segmentsAreSplits;
        startCoord = ownsBar ? endCoord - currentItem[offsetSize] : currentItem[offsetStart] - (isVertical ? 64 : 120);
      } else {
        startCoord = prevItem[offsetStart] + (prevItem[offsetSize] / 2);
      }
      return { startCoord, endCoord, prevNode, nextNode };
    }

    // The ghosts switched on, and the race entrants whose pins are shown
    function getPinSources() {
      const activeList = activeGhostComparisons.filter(g => g && g !== "off");
      const rc = getRaceClient();
      const isSim = rc ? (typeof rc.isSimulating === "function" ? rc.isSimulating() : !!rc.isSimulating) : false;
      const isConn = rc ? (typeof rc.isConnected === "function" ? rc.isConnected() : !!rc.isConnected) : false;
      const isRaceActive = isSim || isConn;
      const areRacePinsOn = rc && typeof rc.areRacePinsVisible === "function" ? rc.areRacePinsVisible() : true;
      const raceEntrants = (isRaceActive && areRacePinsOn)
        ? rc.getRankedEntrants().filter(e => !e.isHost && !e.isMuted)
        : [];
      return { activeList, raceEntrants };
    }

    // The pin lane (track-style "pinLane") reserves space while pins are switched on, whether or
    // not a run is going, so the track keeps its size when the timer starts
    function syncPinRoom(track, activeList, raceEntrants) {
      track.classList.toggle("has-pins", activeList.length > 0 || raceEntrants.length > 0);
    }

    let isPreviewingPins = false;

    /**
     * Outside a run (no ticks): keeps the track's pin room in step with the pins switched on and,
     * in Edit Layout Mode, draws them as preview pins partway through the visible splits (see
     * pinPreviewTime) so the layout can be set up as it will look during the run. Called whenever
     * the track status changes (render, splits, style, ghosts, edit mode).
     */
    function refreshIdlePins() {
      const track = document.getElementById("track");
      if (!track) return;
      const { activeList, raceEntrants } = getPinSources();
      syncPinRoom(track, activeList, raceEntrants);
      // A run in progress (or restored, waiting for LiveSplit's ticks) shows its own pins
      const lastElapsedSec = getLastElapsedSec();
      if (lastElapsedSec > 0) {
        isPreviewingPins = false;
        updateGhostRunner(lastElapsedSec);
        return;
      }
      const isEditMode = !!window.hudLayout?.isEditMode?.();
      const previewSec = isEditMode ? pinPreviewTime(getComparisonTimes(), getTrackWindowStart()) : 0;
      if (previewSec > 0) {
        isPreviewingPins = true;
        updateGhostRunner(previewSec);
      } else if (isPreviewingPins) {
        isPreviewingPins = false;
        hideAllGhostMarkers();
        hideEdgePills();
      }
    }

    function updateGhostRunner(currentSec) {
      const edgeLeft = document.getElementById("ghost-edge-left");
      const edgeRight = document.getElementById("ghost-edge-right");
      const viewport = document.getElementById("track-viewport");
      const track = document.getElementById("track");

      if (!viewport || !track) return;

      const isVertical = track.classList.contains("vertical");
      const splitsList = getSplitsList();
      const comparisonTimes = getComparisonTimes();
      const currentIndex = getCurrentIndex();

      const { activeList, raceEntrants } = getPinSources();
      syncPinRoom(track, activeList, raceEntrants);
      if (getLastElapsedSec() > 0) isPreviewingPins = false;

      if ((activeList.length === 0 && raceEntrants.length === 0) || currentSec === null || currentSec < 0 || splitsList.length === 0) {
        hideAllGhostMarkers();
        if (edgeLeft) edgeLeft.style.display = "none";
        if (edgeRight) edgeRight.style.display = "none";
        refreshLeaderboard();
        return;
      }

      // Pre-calculate runner's current progress in segment for live delta calculations
      let runnerSegProgress = 0;
      if (currentIndex >= 0 && currentIndex < splitsList.length) {
        const curTarget = comparisonTimes[currentIndex];
        const prevTarget = (currentIndex > 0) ? (comparisonTimes[currentIndex - 1] || 0) : 0;
        const dur = curTarget ? (curTarget - prevTarget) : 0;
        const elapsedInSeg = Math.max(0, currentSec - getLastSplitRecordedSec());
        runnerSegProgress = (dur > 0) ? Math.min(1.0, elapsedInSeg / dur) : 0;
      }

      const scrollOffset = isVertical ? viewport.scrollTop : viewport.scrollLeft;
      const rawSpan = isVertical ? viewport.clientHeight : viewport.clientWidth;
      const clientSpan = (rawSpan > 0) ? rawSpan : ((isVertical ? window.innerHeight : window.innerWidth) || 800);
      const visibleMin = (scrollOffset > 0) ? (scrollOffset + 10) : -20;
      const visibleMax = scrollOffset + clientSpan + 20;

      const nodeStart = document.getElementById("node-start");
      if (!nodeStart) return;

      const leftOffscreenGhosts = [];
      const rightOffscreenGhosts = [];
      const renderedMarkerIds = new Set();
      const visibleOnscreenMarkers = [];
      const segmentCoords = (segIdx) => getSegmentCoords(segIdx, isVertical, nodeStart, splitsList.length);

      // 1. Render active comparison ghosts (WR, PB, Best, Avg, Worst)
      activeList.forEach((gId) => {
        const ghostInfo = getGhostInfo(gId);
        if (!ghostInfo) return;

        const marker = getOrCreateGhostMarker(ghostInfo);
        if (!marker) return;
        renderedMarkerIds.add(marker.id);

        const { segIdx, ratio } = window.LiveSplit.GhostMath.calculateGhostProgress(currentSec, ghostInfo.times);
        const coords = segmentCoords(segIdx);
        if (!coords) {
          marker.style.display = "none";
          return;
        }

        const ghostCoord = coords.startCoord + ratio * (coords.endCoord - coords.startCoord);

        // Compute live delta vs this ghost
        const ghostTimes = ghostInfo.times;
        let ghostTimeAtRunnerPos = 0;
        if (currentIndex >= 0 && currentIndex < ghostTimes.length) {
          const gNext = ghostTimes[currentIndex] ?? comparisonTimes[currentIndex] ?? 0;
          const gPrev = (currentIndex === 0) ? 0 : (ghostTimes[currentIndex - 1] ?? (comparisonTimes[currentIndex - 1] || 0));
          ghostTimeAtRunnerPos = gPrev + runnerSegProgress * (gNext - gPrev);
        } else {
          ghostTimeAtRunnerPos = ghostTimes[ghostTimes.length - 1] || 0;
        }

        const liveDeltaGhost = currentSec - ghostTimeAtRunnerPos;
        const isAhead = (liveDeltaGhost <= 0);
        const deltaStr = formatDeltaSeconds(liveDeltaGhost);

        if (ghostCoord < visibleMin) {
          marker.style.display = "none";
          clearMarkerOffsets(marker);
          leftOffscreenGhosts.push({ ghostInfo, deltaStr, isAhead });
        } else if (ghostCoord > visibleMax) {
          marker.style.display = "none";
          clearMarkerOffsets(marker);
          rightOffscreenGhosts.push({ ghostInfo, deltaStr, isAhead });
        } else {
          visibleOnscreenMarkers.push({
            marker,
            coord: ghostCoord,
            coords
          });
        }
      });

      // 2. Render live race competitors (therun.gg / racetime.gg / simulation)
      const raceMarkers = window.LiveSplit.RaceTrackMarkers;
      if (raceMarkers && typeof raceMarkers.renderRaceCompetitorMarkers === "function") {
        raceMarkers.renderRaceCompetitorMarkers({
          raceEntrants,
          splitsList,
          comparisonTimes,
          currentIndex,
          runnerSegProgress,
          currentSec,
          visibleMin,
          visibleMax,
          getSegmentCoords: segmentCoords,
          formatDeltaSeconds,
          leftOffscreenGhosts,
          rightOffscreenGhosts,
          visibleOnscreenMarkers,
          renderedMarkerIds,
          trackElem: track
        });
        const activeIds = new Set(raceEntrants.map(e => e.userId));
        raceMarkers.removeDanglingRaceMarkers(activeIds);
      }

      // 3. Intelligent Mini-Leaderboard Track Pins with Orthogonal Drop Lines
      if (raceMarkers && typeof raceMarkers.layoutTrackPins === "function") {
        raceMarkers.layoutTrackPins(visibleOnscreenMarkers, {
          isVertical,
          visibleMin,
          visibleMax,
          trackElem: track,
          getNodeTextThreshold
        });
      }

      // Hide static template marker and any marker not in rendered set
      const staticMarker = document.getElementById("ghost-marker");
      if (staticMarker) staticMarker.style.display = "none";
      knownGhostMarkers.forEach((m) => {
        if (m && !renderedMarkerIds.has(m.id)) {
          m.style.display = "none";
        }
      });

      // Off-screen edge pills (left/top and right/bottom)
      renderEdgePill(edgeLeft, leftOffscreenGhosts, isVertical ? "▲" : "❮", true);
      renderEdgePill(edgeRight, rightOffscreenGhosts, isVertical ? "▼" : "❯", false);

      // 4. Render F1 Dynamic Leaderboard
      refreshLeaderboard();
    }

    // Persist and refresh the markers after the active ghost list changes
    function onActiveGhostsChanged() {
      saveActiveGhostComparisons();
      hideAllGhostMarkers();

      const lastElapsedSec = getLastElapsedSec();
      if (activeGhostComparisons.length === 1 && activeGhostComparisons[0] === "off") {
        hideEdgePills();
      } else if (lastElapsedSec > 0) {
        updateGhostRunner(lastElapsedSec);
      }
      refreshIdlePins();

      if (window.hudLayout && window.hudLayout.syncTrackModalUI) {
        window.hudLayout.syncTrackModalUI();
      }
    }

    function setGhostComparison(val) {
      if (Array.isArray(val)) {
        activeGhostComparisons = val.filter(Boolean);
      } else if (typeof val === "string") {
        if (val.includes(",")) {
          activeGhostComparisons = val.split(",").map(s => s.trim()).filter(Boolean);
        } else {
          activeGhostComparisons = (!val.trim() || val.trim().toLowerCase() === "off") ? ["off"] : [val.trim()];
        }
      } else {
        activeGhostComparisons = ["off"];
      }
      if (activeGhostComparisons.length === 0) {
        activeGhostComparisons = ["off"];
      }
      onActiveGhostsChanged();
    }

    function toggleGhostComparison(ghostId) {
      const id = (ghostId || "").trim();
      if (!id || id === "off") {
        activeGhostComparisons = ["off"];
      } else {
        const list = activeGhostComparisons.filter(g => g !== "off");
        const idx = list.indexOf(id);
        if (idx !== -1) {
          list.splice(idx, 1);
        } else {
          list.push(id);
        }
        activeGhostComparisons = list.length > 0 ? list : ["off"];
      }
      onActiveGhostsChanged();
    }

    function cycleGhostComparison() {
      const curKey = activeGhostComparisons.filter(g => g !== "off").sort().join(",");
      let curIdx = -1;
      GHOST_PRESETS.forEach((p, idx) => {
        const pKey = p.filter(g => g !== "off").sort().join(",");
        if (pKey === curKey) curIdx = idx;
      });

      const nextIdx = (curIdx + 1) % GHOST_PRESETS.length;
      setGhostComparison(GHOST_PRESETS[nextIdx]);
    }

    // Ghosts on / off without losing the selection (off remembers it, on restores it)
    function areGhostsEnabled() {
      return activeGhostComparisons.some(g => g !== "off");
    }

    function setGhostsEnabled(enabled) {
      if (!!enabled === areGhostsEnabled()) return;
      setGhostComparison(enabled ? [...lastEnabledGhosts] : ["off"]);
    }

    function setGhostOpacity(pct) {
      const parsed = parseInt(pct, 10);
      if (!isNaN(parsed) && parsed >= 30 && parsed <= 100) {
        ghostOpacity = parsed / 100;
        localStorage.setItem(STORAGE_KEYS.GHOST_OPACITY, parsed.toString());
        const track = document.getElementById("track");
        if (track) track.style.setProperty("--ghost-opacity", ghostOpacity);
      }
    }

    return {
      getPrimaryGhost: () => ghostComparison,
      getActiveGhostComparisons: () => [...activeGhostComparisons],
      getGhostOpacity: () => ghostOpacity,
      clearTextThresholdCache: () => nodeThresholdCache.clear(),
      getNodeTextThreshold,
      getOrCreateGhostMarker,
      refreshLeaderboard,
      hideAllGhostMarkers,
      updateGhostRunner,
      refreshIdlePins,
      setGhostComparison,
      toggleGhostComparison,
      cycleGhostComparison,
      areGhostsEnabled,
      setGhostsEnabled,
      setGhostOpacity
    };
  }

  window.LiveSplit = window.LiveSplit || {};
  window.LiveSplit.GhostRunner = {
    pinPreviewTime,
    createGhostRunner,
    renderEdgePill
  };
})();
