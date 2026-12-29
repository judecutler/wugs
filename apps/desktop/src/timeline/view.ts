// The canvas timeline: waveform on top, one lane per tier below, all
// drawn in one devicePixelRatio-aware canvas every animation frame from
// whatever peak strips are cached. Nothing in the draw loop awaits or
// allocates beyond scratch state created up front.
import { token } from "../theme/tokens";
import { AnalysisLayer } from "./analysis-layer";
import { SpectrogramLayer } from "./spectrogram-layer";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  addSegment,
  addTranslation,
  autoSegment,
  roughTime,
  roughUntime,
  shiftTrack,
  deleteSegment,
  deleteSegments,
  editSegmentContent,
  errorText,
  mergeSegments,
  restoreSegments,
  setSegmentTimes,
  speechSpans,
  splitSegment,
  unmergeSegments,
  type PeaksInfo,
  type SegmentRow,
  type TextDetail,
  splitText,
  unsplitText,
} from "../api";
import { h } from "../dom";
import * as playback from "../playback";
import { getToast, getSelection, getState, refreshConflicts, refreshText, reloadTexts, selectSegment, selectText, setMediaSource, showToast, subscribeSelection, type Toast } from "../store";
import { tint } from "../assist/logic";
import { crossedDragThreshold, dragEdge, grabOffset, hitTest, DRAG_PX, type Edge, type Hit } from "./gestures";
import { laneBounds, snapDragged, snapRange, type Span } from "./snap";
import { editRules, roughLines, type EditRules, type Granularity } from "./edit-rules";
import { fixedWhy, followsWhy, hangs, hostAt, placed, timedTrack, type Placed } from "./placed";
import { checkOf, edgeEntry, UndoHistory, type SegmentCheck, type UndoEntry, type UndoStack } from "./undo";
import { StripCache } from "./strips";
import { nextGap, uncovered } from "./gaps";
import { inside, splitBlocker, splitDone } from "./split-text";
import { editBlocker, NO_TRACKS, parseTracks, shuttle, toggleHidden, toggleLocked, toggleMuted, tracksKey, pxPerSecToSlider, sliderToPxPerSec, type Tracks } from "./tracks";
import { THEME_EVENT } from "../theme/theme";
import {
  laneInView,
  maxLaneScroll,
  clamp,
  fitPxPerSec,
  MAX_PX_PER_SEC,
  msToFrame,
  pan,
  timeToX,
  visibleSpanMs,
  xToTime,
  zoomAround,
  zoomBucket,
  type MinMax,
  type Viewport,
} from "./viewport";

export const RULER_H = 22;
export const WAVE_H = 110;
export const TIER_H = 48;
/** The shortest segment a create-drag makes, ms. */
const MIN_SEGMENT_MS = 20;
const MAX_DRAWN_CHANNELS = 2;
/** One keyboard nudge of a segment edge, ms. */
const NUDGE_MS = 10;

/** Timeline edits of the open project, one stack per text. Outlives the
 * view (it is rebuilt when no text is open); another project starts empty. */
export const timelineHistory = new UndoHistory();

const warnFindings = (lines: string[]) => {
  if (lines.length > 0) showToast({ tone: "warn", lines });
};

/** Room under the last track for the "Add track" control. */
export const ADD_ROW_H = 44;
export type Lane = { tierId: string | null; name: string; segments: Placed[] };

type Drag =
  | { kind: "maybe-pan"; startX: number; downMs: number }
  | { kind: "pan"; lastX: number }
  | { kind: "maybe-create"; lane: number; startX: number; anchorMs: number }
  | { kind: "create"; lane: number; anchorMs: number; currentMs: number }
  | { kind: "resize"; id: string; edge: Edge; downX: number; offsetMs: number; active: boolean }
  /** A press on a locked or hidden track: a click seeks, a drag says why nothing moves. */
  | { kind: "refused"; why: string; startX: number; downMs: number | null; told: boolean };

/** A dragged segment's times. The store's rows are never mutated, so a failed
 * save leaves nothing to undo. */
type ResizeDraft = { id: string; startMs: number; endMs: number };

type RulerStep = { ms: number; decimals: number };
const RULER_STEPS: RulerStep[] = [
  { ms: 10, decimals: 2 },
  { ms: 20, decimals: 2 },
  { ms: 50, decimals: 2 },
  { ms: 100, decimals: 1 },
  { ms: 200, decimals: 1 },
  { ms: 500, decimals: 1 },
  { ms: 1000, decimals: 0 },
  { ms: 2000, decimals: 0 },
  { ms: 5000, decimals: 0 },
  { ms: 10_000, decimals: 0 },
  { ms: 30_000, decimals: 0 },
  { ms: 60_000, decimals: 0 },
  { ms: 300_000, decimals: 0 },
  { ms: 600_000, decimals: 0 },
];

function formatTime(ms: number, decimals: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = (ms % 60_000) / 1000;
  return `${minutes}:${seconds.toFixed(decimals).padStart(decimals > 0 ? 3 + decimals : 2, "0")}`;
}

/** Rolling frame statistics for the on-screen perf readout. */
class FrameStats {
  private drawMs = new Float64Array(240);
  private gapMs = new Float64Array(240);
  private scratch = new Float64Array(240);
  private n = 0;
  private lastFrameAt = 0;

  record(drawMs: number, now: number): void {
    const i = this.n % this.drawMs.length;
    this.drawMs[i] = drawMs;
    this.gapMs[i] = this.lastFrameAt === 0 ? 16.7 : now - this.lastFrameAt;
    this.lastFrameAt = now;
    this.n++;
  }

  private filled(): number {
    return Math.min(this.n, this.drawMs.length);
  }

  avgDraw(): number {
    const len = this.filled();
    if (len === 0) return 0;
    let sum = 0;
    for (let i = 0; i < len; i++) sum += this.drawMs[i] ?? 0;
    return sum / len;
  }

  p95Draw(): number {
    const len = this.filled();
    if (len === 0) return 0;
    this.scratch.set(this.drawMs.subarray(0, len));
    this.scratch.subarray(0, len).sort();
    return this.scratch[Math.min(len - 1, Math.floor(len * 0.95))] ?? 0;
  }

  fps(): number {
    const len = this.filled();
    if (len === 0) return 0;
    let sum = 0;
    for (let i = 0; i < len; i++) sum += this.gapMs[i] ?? 0;
    return sum > 0 ? (1000 * len) / sum : 0;
  }
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage full or refused: the toggle still holds for this session.
  }
}

export class TimelineView {
  readonly element: HTMLElement;
  /** Praat's pitch, intensity and formants over the waveform. */
  readonly analysis = new AnalysisLayer();
  readonly spectrogram = new SpectrogramLayer();
  private canvas = h("canvas", { className: "tl-canvas" });
  private editBox = h("input", { className: "tl-edit", hidden: true });
  private confirmBar = h("div", { className: "tl-confirm", hidden: true });
  /** The segment the delete popover asks about, while it is open. */
  private confirmFor: string | null = null;
  /** Closes the popover on a click or Escape anywhere else while it is open. */
  private confirmAway = (ev: Event): void => {
    if (ev instanceof KeyboardEvent ? ev.key === "Escape" : !this.confirmBar.contains(ev.target as Node | null)) this.closeConfirm();
  };
  /** Called when what Split and Merge can do may have changed (selection, text, recording). */
  onEditStateChange: () => void = () => {};
  private ctx: CanvasRenderingContext2D;

  private text: TextDetail | null = null;
  private lanes: Lane[] = [];
  /** Tap to segment: where the last Enter fell while playing (ELAN's segmentation mode). */
  private tapFromMs: number | null = null;
  /** Lock, hide and mute for this text on this computer (tracks.ts). */
  private tracks: Tracks = NO_TRACKS;
  /** Called when a track toggle or the zoom changed, so the panel redraws its headers. */
  onTracksChange: () => void = () => {};
  private info: PeaksInfo | null = null;
  private strips: StripCache | null = null;
  private vpState: Viewport = { t0Ms: 0, pxPerSec: 100, durationMs: 0, widthPx: 800 };
  private selfSelecting = false;
  private unsubscribeSelection: () => void;
  private drag: Drag | null = null;
  private resizeDraft: ResizeDraft | null = null;
  private hoverCursor = "";
  private editing: SegmentRow | null = null;
  /** Speech spans of the loaded recording, for snapping; empty until ready. */
  private spans: Span[] = [];
  private spansFor: string | null = null;
  /** Alt held during the current gesture: snapping off. */
  private altHeld = false;
  private nudging = false;
  /** Edits still waiting on their command: an undo or redo waits for them,
   * so the entry an edit records is on the stack before Ctrl+Z can run. */
  private inflight = new Set<Promise<void>>();

  private stats = new FrameStats();
  showPerf = false;
  private interacted = false;
  private lastLog = 0;
  private sampleOut: MinMax = { min: 0, max: 0 };
  private raf = 0;
  private observer: ResizeObserver;
  private windowMoves: (ev: MouseEvent) => void = () => {};
  private windowUps: (ev: MouseEvent) => void = () => {};
  private colors = { line: "#e7dbb2", ink: "#1b1a17", muted: "#625b4a", accent: "#00718a", selectedBox: "#d6f3f9", unsure: "rgba(214, 170, 40, 0.28)", veryUnsure: "rgba(196, 64, 48, 0.22)", wave: "#00819a", box: "#fffdf4", warn: "#8a5a00", page: "#fff8de", overlay: "rgba(31, 29, 26, 0.82)", overlayInk: "#ffffff", mono: "monospace" };

  constructor() {
    this.element = h("div", { className: "tl-wrap", tabIndex: 0 }, this.canvas, this.laneBar, this.editBox, this.confirmBar);
    this.laneBar.style.top = `${RULER_H + WAVE_H}px`;
    this.laneBar.addEventListener("scroll", () => this.setLaneScroll(this.laneBar.scrollTop));
    const ctx = this.canvas.getContext("2d");
    if (ctx === null) throw new Error("no 2d canvas context");
    this.ctx = ctx;
    this.readColors();
    window.addEventListener(THEME_EVENT, this.onTheme);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.element);
    this.unsubscribeSelection = subscribeSelection(() => {
      this.revealSelected();
      if (this.confirmFor !== null && this.confirmFor !== this.selected) this.closeConfirm();
      this.onEditStateChange();
    });
    this.wireMouse();
    this.wireKeys();
    const loop = (now: number) => {
      const before = performance.now();
      this.draw();
      this.stats.record(performance.now() - before, now);
      this.logMaybe(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** The canvas cannot follow CSS, so it reads the theme's tokens again when the theme changes. */
  private readColors() {
    this.colors = {
      line: token("--line", this.colors.line),
      ink: token("--ink", this.colors.ink),
      page: token("--bg", this.colors.page),
      muted: token("--muted", this.colors.muted),
      accent: token("--accent", this.colors.accent),
      selectedBox: token("--accent-soft", this.colors.selectedBox),
      unsure: token("--machine-unsure", this.colors.unsure),
      veryUnsure: token("--machine-very-unsure", this.colors.veryUnsure),
      wave: token("--wave", this.colors.wave),
      box: token("--surface-raised", this.colors.box),
      warn: token("--warn", this.colors.warn),
      overlay: token("--overlay-bg", this.colors.overlay),
      overlayInk: token("--overlay-ink", this.colors.overlayInk),
      mono: token("--font-mono", this.colors.mono),
    };
  }
  private onTheme = () => this.readColors();

  dispose(): void {
    window.removeEventListener(THEME_EVENT, this.onTheme);
    cancelAnimationFrame(this.raf);
    this.unsubscribeSelection();
    this.observer.disconnect();
    window.removeEventListener("mousemove", this.windowMoves);
    window.removeEventListener("mouseup", this.windowUps);
    this.closeConfirm();
    playback.setMuted(false);
    playback.setSource(null);
    setMediaSource(null);
  }

  private vp(): Viewport {
    return this.vpState;
  }

  /** The stretch of recording on screen, and how long the recording is. */
  visibleRange(): { startMs: number; endMs: number; durationMs: number } {
    const v = this.vpState;
    return { startMs: v.t0Ms, endMs: v.t0Ms + visibleSpanMs(v), durationMs: v.durationMs };
  }

  private setVp(next: Viewport): void {
    this.vpState = clamp(next);
  }

  // ------------------------------------------------------------ data in

  setText(text: TextDetail | null): void {
    const sameText = this.text !== null && text !== null && this.text.id === text.id;
    this.text = text;
    if (!sameText) {
      this.closeEditor(false);
      this.tracks = text === null ? NO_TRACKS : parseTracks(readStored(tracksKey(text.id)));
      playback.setMuted(this.tracks.muted);
    }
    // The popover never outlives its segment (deleted here, by an undo, or on another device).
    if (this.confirmFor !== null && (!sameText || text?.segments.some((x) => x.id === this.confirmFor) !== true)) this.closeConfirm();
    this.lanes = [];
    if (text !== null) {
      const byTier = new Map<string, Placed[]>();
      for (const seg of placed(text.segments)) {
        if (seg.startMs === null || seg.endMs === null) continue;
        const list = byTier.get(seg.tier);
        if (list === undefined) byTier.set(seg.tier, [seg]);
        else list.push(seg);
      }
      if (text.tiers.length === 0) {
        // No tier yet: one virtual lane; the first segment drawn on it
        // creates the default utterance tier (tierId null does that).
        this.lanes.push({ tierId: null, name: "utterance", segments: [] });
      }
      for (const tier of text.tiers) {
        this.lanes.push({ tierId: tier.id, name: tier.name, segments: byTier.get(tier.id) ?? [] });
      }
    }
    if (!sameText) this.setLaneScroll(0);
    this.fitLaneBar();
    this.fitDuration();
    if (!sameText && text !== null) this.showOwnPart();
    this.onEditStateChange();
    this.onTracksChange();
  }

  /** A text about part of a recording opens on that part, playhead at its start. */
  private showOwnPart(): void {
    const own = this.ownView();
    if (own === null || this.text?.span == null) return;
    this.setVp(own);
    const now = playback.currentMs();
    if (!playback.isPlaying() && (now < this.text.span.start || now >= (this.text.span.end ?? Infinity))) this.seek(this.text.span.start);
  }

  setMedia(info: PeaksInfo | null, sourceId: string | null): void {
    this.analysis.setSource(info !== null ? sourceId : null);
    this.spectrogram.setSource(info !== null ? sourceId : null);
    this.info = info;
    this.strips = info !== null && sourceId !== null ? new StripCache(sourceId, info.sampleRate, info.durationMs) : null;
    // Another panel may have loaded this recording to play a segment
    // (src/hear.ts): loading it again would cut that playing short.
    const url = info !== null ? convertFileSrc(info.mediaPath) : null;
    if (url === null || playback.sourceUrl() !== url) playback.setSource(url);
    setMediaSource(info !== null ? sourceId : null);
    // Spans for snapping come in the background, computed once per
    // recording; until they arrive, edges simply do not snap.
    this.spans = [];
    this.spansFor = info !== null ? sourceId : null;
    if (info !== null && sourceId !== null) {
      // Word-level spans, so an edge drawn inside a long utterance still
      // finds the nearest word edge.
      speechSpans({ source: sourceId, granularity: "word" })
        .then((spans) => {
          if (this.spansFor === sourceId) {
            this.spans = spans;
            // The "next speech with no segment" button counts from these.
            this.onEditStateChange();
          }
        })
        .catch(() => {});
    }
    this.fitDuration();
    const v = this.vp();
    this.setVp({ ...v, t0Ms: 0, pxPerSec: fitPxPerSec(v) });
    this.showOwnPart();
    this.onEditStateChange();
  }

  laneNames(): string[] {
    return this.lanes.map((l) => l.name);
  }

  /** The track headers: one row per lane, in drawing order. A lane with no
   * tier yet (an empty text) has no toggles. */
  trackRows(): { tierId: string | null; name: string; hidden: boolean; locked: boolean }[] {
    const t = this.tracks;
    return this.lanes.map((l) => ({
      tierId: l.tierId,
      name: l.name,
      hidden: l.tierId !== null && t.hidden.includes(l.tierId),
      locked: l.tierId !== null && t.locked.includes(l.tierId),
    }));
  }

  get muted(): boolean {
    return this.tracks.muted;
  }

  toggleTrack(tierId: string, what: "hidden" | "locked"): void {
    this.setTracks(what === "hidden" ? toggleHidden(this.tracks, tierId) : toggleLocked(this.tracks, tierId));
    // A segment that just went out of sight cannot stay selected.
    const sel = this.selected === null ? null : this.findSegment(this.selected);
    if (what === "hidden" && sel !== null && sel.tier === tierId && this.tracks.hidden.includes(tierId)) this.select(null);
  }

  toggleMute(): void {
    this.setTracks(toggleMuted(this.tracks));
  }

  private setTracks(next: Tracks): void {
    // The inline editor never outlives a lock or hide of its own track:
    // keep what was typed, then the toggle applies.
    if (this.editing !== null) this.closeEditor(true);
    this.tracks = next;
    playback.setMuted(next.muted);
    const id = this.text?.id;
    if (id !== undefined) writeStored(tracksKey(id), JSON.stringify(next));
    this.closeConfirm();
    this.onEditStateChange();
    this.onTracksChange();
  }

  /** Why segments on this lane cannot change now, or null. */
  private laneBlock(lane: Lane | null | undefined): string | null {
    return lane === null || lane === undefined || lane.tierId === null ? null : editBlocker(this.tracks, lane.tierId, lane.name);
  }

  /** Why nothing can be drawn on this lane, or null: locked, hidden, or a
   * track whose annotations take their times from another. */
  private drawBlock(lane: Lane | null | undefined): string | null {
    const tiers = this.text?.tiers ?? [];
    return this.laneBlock(lane) ?? followsWhy(tiers.find((t) => t.id === lane?.tierId), tiers);
  }

  /** Why this segment's times cannot change, or null. */
  private fixed(seg: Placed): string | null {
    return fixedWhy(seg, this.text?.segments ?? [], this.text?.tiers ?? []);
  }

  private isHidden(lane: Lane): boolean {
    return lane.tierId !== null && this.tracks.hidden.includes(lane.tierId);
  }

  /** The selected segment's track refuses edits: say so and return true. */
  private refuseSelected(): boolean {
    const seg = this.selected === null ? null : this.findSegment(this.selected);
    const why = seg === null ? null : this.laneBlock(this.laneOf(seg));
    if (why !== null) showToast({ tone: "info", lines: [why] });
    return why !== null;
  }

  // ------------------------------------------------------- zoom and transport

  durationMs(): number {
    return this.vpState.durationMs;
  }

  hasRecording(): boolean {
    return this.info !== null;
  }

  /** The zoom slider's position, 0 (whole recording) to 1000 (closest). */
  zoomSlider(): number {
    const v = this.vp();
    return pxPerSecToSlider(v.pxPerSec, fitPxPerSec(v), MAX_PX_PER_SEC);
  }

  /** Zoom to a slider position, keeping the playhead in place when it is on screen. */
  setZoomSlider(value: number): void {
    const v = this.vp();
    this.zoomTo(sliderToPxPerSec(value, fitPxPerSec(v), MAX_PX_PER_SEC));
  }

  zoomBy(factor: number): void {
    this.zoomTo(this.vp().pxPerSec * factor);
  }

  /** The text's own part of the recording on screen; the whole recording
   * when it has no part of its own, or when its part already fills the view. */
  fit(): void {
    const v = this.vp();
    const own = this.ownView();
    const there = own !== null && Math.abs(own.t0Ms - v.t0Ms) < 1 && Math.abs(own.pxPerSec - v.pxPerSec) < 0.01;
    this.setVp(own !== null && !there ? own : { ...v, t0Ms: 0, pxPerSec: fitPxPerSec(v) });
  }

  /** The view of the text's own part with a little either side, or null. */
  private ownView(): Viewport | null {
    const own = this.text?.span ?? null;
    if (own === null || this.info === null) return null;
    const v = this.vp();
    const end = own.end ?? v.durationMs;
    const pad = Math.max(500, (end - own.start) * 0.02);
    const from = Math.max(0, own.start - pad);
    return clamp({ ...v, t0Ms: from, pxPerSec: (v.widthPx * 1000) / Math.max(1, Math.min(v.durationMs, end + pad) - from) });
  }

  /** Where the recording would be split, and why it cannot be now. */
  splitTextAt(): { atMs: number; why: string | null } {
    const atMs = Math.round(playback.currentMs());
    return { atMs, why: this.text === null ? "Open a text first." : splitBlocker(this.info !== null, atMs, this.text.span ?? null, this.durationMs()) };
  }

  /** Make the recording from `atMs` on a new text called `title`. */
  async splitIntoTexts(atMs: number, title: string): Promise<void> {
    await this.track(this.splitIntoTextsNow(atMs, title));
  }

  private async splitIntoTextsNow(atMs: number, title: string): Promise<void> {
    const text = this.text;
    if (text === null) return;
    const stack = this.history();
    try {
      let done = await splitText({ textId: text.id, atMs, title });
      let told: Toast | null = null;
      stack?.push({
        label: "split into texts",
        undo: async () => {
          await unsplitText({ split: done });
          // Its message offers to open the text that is now gone.
          if (told !== null && getToast() === told) showToast(null);
        },
        redo: async () => {
          done = await splitText({ textId: text.id, atMs, title });
        },
      });
      await this.afterEdit();
      told = { tone: "info", lines: [splitDone(done.title, done.sentences), "Undo on the Timeline puts it back until the new text is edited."], action: { label: "Open it", run: () => void selectText(done.newText) } };
      showToast(told);
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
    }
  }

  private zoomTo(pxPerSec: number): void {
    const v = this.vp();
    const head = playback.currentMs();
    const onScreen = this.info !== null && head >= v.t0Ms && head <= v.t0Ms + visibleSpanMs(v);
    const anchorX = onScreen ? timeToX(v, head) : v.widthPx / 2;
    this.setVp(zoomAround(v, anchorX, pxPerSec / v.pxPerSec));
  }

  /** Move the playhead to t, scrolling it into view. */
  seekTo(tMs: number): void {
    this.seek(tMs);
    const v = this.vp();
    const span = visibleSpanMs(v);
    if (tMs < v.t0Ms || tMs > v.t0Ms + span) this.setVp({ ...v, t0Ms: tMs - span * 0.1 });
  }

  playPause(): void {
    this.togglePlay();
  }

  /** Duration: the recording's, or past the last timed segment when only
   * the annotations exist (an ELAN import without its media still lays out). */
  private fitDuration(): void {
    let duration = this.info?.durationMs ?? 0;
    for (const lane of this.lanes) {
      for (const seg of lane.segments) duration = Math.max(duration, (seg.endMs ?? 0) + 2000);
    }
    this.setVp({ ...this.vp(), durationMs: duration });
  }

  // ---------------------------------------------------- tracks that do not fit

  /** How far the tracks are scrolled down, px; the ruler and waveform stay. */
  private laneScroll = 0;
  /** The native scrollbar beside the tracks; its position is `laneScroll`. */
  private laneBar = h("div", { className: "tl-lane-bar", hidden: true }, h("div"));
  /** The panel moves its track headers along. */
  onLaneScroll: (px: number) => void = () => {};

  private laneRoom(): number {
    return this.element.getBoundingClientRect().height - RULER_H - WAVE_H;
  }

  private fitLaneBar(): void {
    const max = maxLaneScroll(this.lanes.length, TIER_H, ADD_ROW_H, this.laneRoom());
    const inner = this.laneBar.firstElementChild as HTMLElement;
    this.laneBar.hidden = max === 0;
    inner.style.height = `${this.laneRoom() + max}px`;
    if (this.laneScroll > max || max === 0) this.setLaneScroll(max === 0 ? 0 : max);
  }

  private setLaneScroll(px: number): void {
    const to = Math.max(0, Math.min(px, maxLaneScroll(this.lanes.length, TIER_H, ADD_ROW_H, this.laneRoom())));
    if (this.laneBar.scrollTop !== to) this.laneBar.scrollTop = to;
    if (to === this.laneScroll) return;
    // The text box is placed over its segment, so it goes before the tracks move.
    if (this.editing !== null) this.closeEditor(true);
    this.laneScroll = to;
    this.onLaneScroll(to);
  }

  scrollLanes(byPx: number): void {
    this.setLaneScroll(this.laneScroll + byPx);
  }

  /** Set while `picture` draws: no playhead, selection, machine tints or drafts. */
  private forPicture = false;
  /** Where the pointer is over the waveform band, for the analysis readout. */
  private hoverMs: number | null = null;

  /** What the view shows as a PNG (data URL) for a paper or a handout: the
   * ruler, waveform, spectrogram and curves that are on, and every track,
   * on white, at three times the screen's size so it prints sharp, each
   * track's name in a margin on its left. Null with no text. */
  picture(scale = 3): string | null {
    if (this.text === null) return null;
    const rect = this.element.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const used = RULER_H + WAVE_H + this.lanes.length * TIER_H + 1;
    this.forPicture = true;
    try {
      this.canvas.width = Math.floor(w * scale);
      this.canvas.height = Math.floor(used * scale);
      this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
      this.draw();
      const out = document.createElement("canvas");
      const c = out.getContext("2d");
      if (c === null) return null;
      // The margin is as wide as the longest track name.
      const font = "12px system-ui";
      c.font = font;
      const margin = Math.ceil(Math.min(160, Math.max(0, ...this.lanes.map((l) => c.measureText(l.name).width))) + 16);
      out.width = this.canvas.width + Math.round(margin * scale);
      out.height = this.canvas.height;
      c.fillStyle = "#ffffff";
      c.fillRect(0, 0, out.width, out.height);
      c.drawImage(this.canvas, Math.round(margin * scale), 0);
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.font = font;
      c.fillStyle = this.colors.ink;
      c.textBaseline = "middle";
      this.lanes.forEach((lane, i) => {
        if (this.isHidden(lane)) return;
        c.save();
        c.beginPath();
        c.rect(0, 0, margin - 8, used);
        c.clip();
        c.fillText(lane.name, 6, RULER_H + WAVE_H + i * TIER_H + TIER_H / 2);
        c.restore();
      });
      return out.toDataURL("image/png");
    } finally {
      this.forPicture = false;
      this.resize();
    }
  }

  private resize(): void {
    const rect = this.element.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(rect.width));
    const hgt = Math.max(1, Math.floor(rect.height));
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(hgt * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${hgt}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.setVp({ ...this.vp(), widthPx: w });
    this.fitLaneBar();
    // Setting the canvas size clears it, and this runs after the frame's
    // draw: draw again now, or the frame paints blank.
    this.draw();
  }

  // ------------------------------------------------------------- drawing

  private draw(): void {
    const v = this.vp();
    const ctx = this.ctx;
    const w = v.widthPx;
    const hgt = this.canvas.height / (window.devicePixelRatio || 1);
    ctx.clearRect(0, 0, w, hgt);
    if (this.text === null) return;

    if (this.strips !== null && this.info !== null) {
      const channels = Math.min(this.info.channels, MAX_DRAWN_CHANNELS);
      for (let c = 0; c < channels; c++) this.strips.prefetch(v, c);
      this.spectrogram.draw(this.ctx, v, RULER_H, WAVE_H);
      this.drawWave(v, channels);
      if (!this.forPicture) this.drawSpeech(v);
      this.analysis.draw(this.ctx, v, RULER_H, WAVE_H, this.forPicture ? null : this.hoverMs);
    } else {
      ctx.fillStyle = this.colors.muted;
      ctx.font = "12px system-ui";
      ctx.fillText("No recording loaded. Pick a source above or import a WAV.", 12, RULER_H + WAVE_H / 2);
    }
    this.drawRuler(v);
    this.drawLanes(v);
    if (this.forPicture) return;
    this.drawElsewhere(v, hgt);
    this.drawCursor(v);
    if (this.showPerf) this.drawPerf();
  }

  /** Veil what is another text's part of this recording. */
  private drawElsewhere(v: Viewport, height: number): void {
    const own = this.text?.span ?? null;
    if (own === null || this.info === null) return;
    const ctx = this.ctx;
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = this.colors.page;
    const from = timeToX(v, own.start);
    const to = own.end === null ? v.widthPx : timeToX(v, own.end);
    if (from > 0) ctx.fillRect(0, RULER_H, Math.min(from, v.widthPx), height - RULER_H);
    if (to < v.widthPx) ctx.fillRect(Math.max(0, to), RULER_H, v.widthPx - Math.max(0, to), height - RULER_H);
    ctx.globalAlpha = 1;
  }

  private drawWave(v: Viewport, channels: number): void {
    const ctx = this.ctx;
    const strips = this.strips;
    const info = this.info;
    if (strips === null || info === null) return;
    const bucket = zoomBucket(v.pxPerSec);
    const laneH = WAVE_H / channels;
    const msPerPx = 1000 / v.pxPerSec;
    ctx.strokeStyle = this.colors.wave;
    ctx.lineWidth = 1;
    ctx.globalAlpha = this.analysis.showing() || this.spectrogram.showing() ? 0.3 : 1;
    for (let c = 0; c < channels; c++) {
      const mid = RULER_H + laneH * c + laneH / 2;
      const amp = laneH / 2 - 2;
      ctx.beginPath();
      for (let x = 0; x < v.widthPx; x++) {
        const t = v.t0Ms + x * msPerPx;
        if (t >= v.durationMs) break;
        const f0 = msToFrame(t, info.sampleRate);
        const f1 = msToFrame(t + msPerPx, info.sampleRate);
        if (!strips.sample(bucket, c, t, f0, f1, this.sampleOut)) continue;
        const lo = mid - (this.sampleOut.min / 32768) * amp;
        const hi = mid - (this.sampleOut.max / 32768) * amp;
        ctx.moveTo(x + 0.5, Math.min(lo, hi));
        ctx.lineTo(x + 0.5, Math.max(lo, hi) + 1);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = this.colors.line;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H + WAVE_H + 0.5);
    ctx.lineTo(v.widthPx, RULER_H + WAVE_H + 0.5);
    ctx.stroke();
  }

  /** A thin band along the waveform's foot where speech was found: the
   * edges a drawn or dragged segment snaps to. */
  private drawSpeech(v: Viewport): void {
    const ctx = this.ctx;
    const end = v.t0Ms + visibleSpanMs(v);
    ctx.fillStyle = "rgba(46, 94, 78, 0.35)";
    for (const [s, e] of this.spans) {
      if (e < v.t0Ms || s > end) continue;
      const x0 = timeToX(v, s);
      ctx.fillRect(x0, RULER_H + WAVE_H - 4, Math.max(1, timeToX(v, e) - x0), 3);
    }
  }

  private drawRuler(v: Viewport): void {
    const ctx = this.ctx;
    const step = RULER_STEPS.find((s) => (s.ms / 1000) * v.pxPerSec >= 70) ?? { ms: 600_000, decimals: 0 };
    ctx.fillStyle = this.colors.muted;
    ctx.strokeStyle = this.colors.line;
    ctx.font = "10px system-ui";
    ctx.beginPath();
    const first = Math.floor(v.t0Ms / step.ms) * step.ms;
    const end = v.t0Ms + visibleSpanMs(v);
    for (let t = first; t <= end; t += step.ms) {
      const x = Math.round(timeToX(v, t)) + 0.5;
      ctx.moveTo(x, RULER_H - 6);
      ctx.lineTo(x, RULER_H);
      ctx.fillText(formatTime(t, step.decimals), x + 3, RULER_H - 8);
    }
    ctx.moveTo(0, RULER_H + 0.5);
    ctx.lineTo(v.widthPx, RULER_H + 0.5);
    ctx.stroke();
  }

  private drawLanes(v: Viewport): void {
    const ctx = this.ctx;
    const scroll = this.forPicture ? 0 : this.laneScroll;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, RULER_H + WAVE_H + (scroll > 0 ? 1 : 0), v.widthPx, this.canvas.height);
    ctx.clip();
    for (let i = 0; i < this.lanes.length; i++) {
      const lane = this.lanes[i];
      if (lane === undefined) continue;
      const top = RULER_H + WAVE_H + i * TIER_H - scroll;
      ctx.strokeStyle = this.colors.line;
      ctx.beginPath();
      ctx.moveTo(0, top + TIER_H + 0.5);
      ctx.lineTo(v.widthPx, top + TIER_H + 0.5);
      ctx.stroke();
      if (this.isHidden(lane)) continue;
      // A locked track draws faded, the way video editors grey a locked track.
      if (this.laneBlock(lane) !== null) ctx.globalAlpha = 0.55;
      for (const seg of lane.segments) {
        const draft = this.resizeDraft;
        this.drawSegment(v, draft !== null && draft.id === seg.id ? { ...seg, ...draft } : seg, top);
      }
      ctx.globalAlpha = 1;
      if (this.drag?.kind === "create" && this.drag.lane === i && !this.forPicture) {
        const r = this.createRange(i, this.drag.anchorMs, this.drag.currentMs);
        const x0 = timeToX(v, r.startMs);
        const x1 = timeToX(v, r.endMs);
        ctx.fillStyle = "rgba(46, 94, 78, 0.18)";
        ctx.fillRect(x0, top + 4, x1 - x0, TIER_H - 8);
      }
    }
    ctx.restore();
  }

  private drawSegment(v: Viewport, seg: SegmentRow, top: number): void {
    if (seg.startMs === null || seg.endMs === null) return;
    const ctx = this.ctx;
    const x0 = timeToX(v, seg.startMs);
    const x1 = timeToX(v, seg.endMs);
    if (x1 < 0 || x0 > v.widthPx) return;
    const y = top + 4;
    const hgt = TIER_H - 8;
    const selected = seg.id === this.selected && !this.forPicture;
    // Machine output stays tinted until a person edits it.
    const machine = seg.machine === null || this.forPicture ? null : tint(seg.machine);
    ctx.fillStyle = machine === "very-unsure" ? this.colors.veryUnsure : machine === "unsure" ? this.colors.unsure : selected ? this.colors.selectedBox : this.colors.box;
    ctx.strokeStyle = selected ? this.colors.accent : this.colors.line;
    ctx.lineWidth = selected ? 2 : 1;
    ctx.fillRect(x0, y, x1 - x0, hgt);
    ctx.strokeRect(x0 + 0.5, y + 0.5, x1 - x0 - 1, hgt - 1);
    ctx.lineWidth = 1;
    if (x1 - x0 > 24 && seg.content !== "") {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0 + 3, y, x1 - x0 - 6, hgt);
      ctx.clip();
      ctx.fillStyle = this.colors.ink;
      ctx.font = "12px system-ui";
      ctx.fillText(seg.content, x0 + 6, y + hgt / 2 + 4);
      ctx.restore();
    }
  }

  private drawCursor(v: Viewport): void {
    if (this.info === null) return;
    const tMs = playback.currentMs();
    if (playback.isPlaying()) this.followCursor(v, tMs);
    const x = Math.round(timeToX(this.vp(), tMs)) + 0.5;
    if (x < 0 || x > this.vp().widthPx) return;
    const ctx = this.ctx;
    ctx.strokeStyle = this.colors.warn;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, RULER_H + WAVE_H + this.lanes.length * TIER_H);
    ctx.stroke();
  }

  private followCursor(v: Viewport, tMs: number): void {
    const x = timeToX(v, tMs);
    if (x > v.widthPx * 0.9 || x < 0) {
      this.setVp({ ...v, t0Ms: tMs - visibleSpanMs(v) * 0.1 });
    }
  }

  private drawPerf(): void {
    const ctx = this.ctx;
    const strips = this.strips;
    const hits = strips?.hits ?? 0;
    const misses = strips?.misses ?? 0;
    const rate = hits + misses > 0 ? (100 * hits) / (hits + misses) : 100;
    const line1 = `draw ${this.stats.avgDraw().toFixed(2)} ms avg · ${this.stats.p95Draw().toFixed(2)} ms p95`;
    const line2 = `${this.stats.fps().toFixed(0)} fps · strip hits ${rate.toFixed(1)}%`;
    const w = 240;
    ctx.fillStyle = this.colors.overlay;
    ctx.fillRect(this.vp().widthPx - w - 8, 8, w, 40);
    ctx.fillStyle = this.colors.overlayInk;
    ctx.font = `11px ${this.colors.mono}`;
    ctx.fillText(line1, this.vp().widthPx - w, 24);
    ctx.fillText(line2, this.vp().widthPx - w, 40);
  }

  private logMaybe(now: number): void {
    if (!this.interacted || now - this.lastLog < 5000) return;
    this.lastLog = now;
    this.interacted = false;
    const strips = this.strips;
    const hits = strips?.hits ?? 0;
    const misses = strips?.misses ?? 0;
    const rate = hits + misses > 0 ? (100 * hits) / (hits + misses) : 100;
    console.log(
      `[timeline] draw ${this.stats.avgDraw().toFixed(2)}ms avg, ${this.stats.p95Draw().toFixed(2)}ms p95, ` +
        `${this.stats.fps().toFixed(0)} fps, strip hits ${rate.toFixed(1)}%`,
    );
  }

  // --------------------------------------------------------- interaction

  private laneAt(y: number): number {
    if (y < RULER_H + WAVE_H) return -1;
    const i = Math.floor((y - RULER_H - WAVE_H + this.laneScroll) / TIER_H);
    return i >= 0 && i < this.lanes.length ? i : -1;
  }

  private hitAt(lane: Lane, x: number): { hit: Hit; seg: Placed } | null {
    if (this.isHidden(lane)) return null;
    const hit = hitTest(this.vp(), lane.segments, x);
    const seg = hit === null ? undefined : lane.segments.find((c) => c.id === hit.id);
    if (hit === null || seg === undefined) return null;
    // Nothing to grab at the edge of one that follows another.
    return { hit: seg.follows === undefined ? hit : { kind: "body", id: hit.id }, seg };
  }

  private wireMouse(): void {
    const pos = (ev: MouseEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    this.canvas.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      this.interacted = true;
      const { x } = pos(ev);
      if (ev.altKey) {
        this.scrollLanes(ev.deltaY);
      } else if (ev.shiftKey) {
        this.setVp(pan(this.vp(), ev.deltaY !== 0 ? ev.deltaY : ev.deltaX));
      } else if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) {
        // Two fingers sideways on a trackpad, or a wheel tilted: along the recording.
        this.setVp(pan(this.vp(), ev.deltaX));
      } else {
        this.setVp(zoomAround(this.vp(), x, Math.exp(-ev.deltaY * 0.0022)));
      }
    }, { passive: false });

    this.canvas.addEventListener("mousedown", (ev) => {
      this.altHeld = ev.altKey;
      if (this.editing !== null) this.closeEditor(true);
      this.element.focus();
      const { x, y } = pos(ev);
      const tMs = xToTime(this.vp(), x);
      if (ev.button === 1) {
        ev.preventDefault();
        this.drag = { kind: "pan", lastX: x };
        return;
      }
      if (ev.button !== 0) return;
      const laneIdx = this.laneAt(y);
      const lane = laneIdx === -1 ? undefined : this.lanes[laneIdx];
      if (lane === undefined) {
        this.drag = { kind: "maybe-pan", startX: x, downMs: tMs };
        return;
      }
      const found = this.hitAt(lane, x);
      // A locked or hidden track still selects and seeks, but nothing on it moves.
      const why = this.laneBlock(lane);
      const blocked = why !== null;
      if (found !== null) {
        this.select(found.seg.id);
        if (found.hit.kind === "edge" && why !== null) this.drag = { kind: "refused", why, startX: x, downMs: null, told: false };
        if (found.hit.kind === "edge" && !blocked) {
          const edgeMs = (found.hit.edge === "start" ? found.seg.startMs : found.seg.endMs) ?? tMs;
          this.drag = {
            kind: "resize",
            id: found.seg.id,
            edge: found.hit.edge,
            downX: x,
            offsetMs: grabOffset(edgeMs, tMs),
            active: false,
          };
        }
        return;
      }
      this.select(null);
      const undrawn = this.drawBlock(lane);
      this.drag = undrawn !== null ? { kind: "refused", why: undrawn, startX: x, downMs: tMs, told: false } : { kind: "maybe-create", lane: laneIdx, startX: x, anchorMs: tMs };
    });

    this.windowMoves = (ev) => {
      const { x, y } = pos(ev);
      const drag = this.drag;
      if (drag === null) {
        this.updateHoverCursor(x, y);
        const inBand = x >= 0 && x <= this.vp().widthPx && y >= RULER_H && y < RULER_H + WAVE_H;
        this.hoverMs = inBand ? Math.max(0, xToTime(this.vp(), x)) : null;
        return;
      }
      this.interacted = true;
      this.altHeld = ev.altKey;
      const tMs = Math.max(0, xToTime(this.vp(), x));
      switch (drag.kind) {
        case "maybe-pan":
          if (Math.abs(x - drag.startX) > DRAG_PX) this.drag = { kind: "pan", lastX: x };
          break;
        case "pan":
          this.setVp(pan(this.vp(), drag.lastX - x));
          drag.lastX = x;
          break;
        case "refused":
          if (!drag.told && Math.abs(x - drag.startX) > DRAG_PX) {
            drag.told = true;
            showToast({ tone: "info", lines: [drag.why] });
          }
          break;
        case "maybe-create":
          if (Math.abs(x - drag.startX) > DRAG_PX) {
            this.drag = { kind: "create", lane: drag.lane, anchorMs: drag.anchorMs, currentMs: tMs };
          }
          break;
        case "create":
          drag.currentMs = tMs;
          break;
        case "resize": {
          if (!drag.active && !crossedDragThreshold(drag.downX, x)) break;
          drag.active = true;
          const seg = this.findSegment(drag.id);
          if (seg === null || seg.startMs === null || seg.endMs === null) break;
          // Optimistic: the box follows the mouse on a copy; the intent
          // commits on release and the store refresh squares everything up.
          let { startMs, endMs } = dragEdge(drag.edge, seg.startMs, seg.endMs, tMs, drag.offsetMs, MIN_SEGMENT_MS);
          if (!this.altHeld) {
            // Pull the moved edge out to where speech starts or ends, never
            // onto a neighbour; Alt drags freely.
            const b = laneBounds(this.laneOf(seg)?.segments ?? [], seg.startMs, seg.endMs, seg.id);
            // Only outward of where the edge was: trimming inward stays put.
            if (drag.edge === "start") startMs = Math.min(snapDragged("start", startMs, seg.startMs, this.spans, b.lo), endMs - MIN_SEGMENT_MS);
            else endMs = Math.max(snapDragged("end", endMs, seg.endMs, this.spans, b.hi), startMs + MIN_SEGMENT_MS);
          }
          this.resizeDraft = { id: drag.id, startMs, endMs };
          break;
        }
      }
    };
    window.addEventListener("mousemove", this.windowMoves);

    this.windowUps = (ev: MouseEvent) => {
      this.altHeld = ev.altKey;
      const drag = this.drag;
      this.drag = null;
      if (drag === null) return;
      switch (drag.kind) {
        case "maybe-pan":
          this.seek(drag.downMs);
          break;
        case "refused":
          if (!drag.told && drag.downMs !== null) this.seek(drag.downMs);
          break;
        case "create":
          void this.track(this.commitCreate(drag.lane, drag.anchorMs, drag.currentMs));
          break;
        case "resize":
          if (drag.active) void this.track(this.commitResize(drag.edge));
          break;
        case "pan":
        case "maybe-create":
          break;
      }
    };
    window.addEventListener("mouseup", this.windowUps);

    this.canvas.addEventListener("dblclick", (ev) => {
      const { x, y } = pos(ev);
      const laneIdx = this.laneAt(y);
      const lane = laneIdx === -1 ? undefined : this.lanes[laneIdx];
      if (lane === undefined) return;
      const seg = this.hitAt(lane, x)?.seg;
      const tier = this.text?.tiers.find((t) => t.id === lane.tierId);
      if (seg === undefined && !hangs(tier)) return;
      const why = this.laneBlock(lane);
      if (why !== null) {
        showToast({ tone: "info", lines: [why] });
      } else if (seg !== undefined) {
        this.openEditor(seg, laneIdx);
      } else {
        // Empty space on a dependent track: a new annotation of the segment above it.
        const host = hostAt(tier, this.lanes.flatMap((l) => l.segments), xToTime(this.vp(), x));
        if (host === null) showToast({ tone: "info", lines: [followsWhy(tier, this.text?.tiers ?? []) ?? ""] });
        else this.openEditor({ ...host, id: "", tier: lane.tierId ?? "", content: "", parent: host.id, follows: host.id, machine: null }, laneIdx);
      }
    });
  }

  private updateHoverCursor(x: number, y: number): void {
    const laneIdx = this.laneAt(y);
    const lane = laneIdx === -1 ? undefined : this.lanes[laneIdx];
    let cursor = "";
    if (lane !== undefined && this.laneBlock(lane) === null && this.hitAt(lane, x)?.hit.kind === "edge") cursor = "ew-resize";
    else if (y < RULER_H + WAVE_H) cursor = "pointer";
    if (cursor !== this.hoverCursor) {
      this.hoverCursor = cursor;
      this.canvas.style.cursor = cursor;
    }
  }

  private wireKeys(): void {
    this.element.addEventListener("keydown", (ev) => {
      if (this.editing !== null) return;
      const mod = ev.ctrlKey || ev.metaKey;
      if (mod && !ev.altKey && (ev.key === "z" || ev.key === "Z")) {
        ev.preventDefault();
        void (ev.shiftKey ? this.redo() : this.undo());
        return;
      }
      if (mod && !ev.altKey && (ev.key === "y" || ev.key === "Y")) {
        ev.preventDefault();
        void this.redo();
        return;
      }
      if (mod || ev.altKey) return;
      const move = shuttle(ev.key);
      if (move !== null && !ev.shiftKey) {
        ev.preventDefault();
        if (this.info === null) return;
        if (move.kind === "seek") this.seekTo(Math.max(0, playback.currentMs() + move.byMs));
        else if (move.kind === "pause") playback.pause();
        else if (!playback.isPlaying()) playback.toggle();
        return;
      }
      if (ev.key === "Home" || ev.key === "End") {
        ev.preventDefault();
        this.seekTo(ev.key === "Home" ? 0 : this.vp().durationMs);
        return;
      }
      if (ev.key === "Z" && ev.shiftKey) {
        ev.preventDefault();
        this.fit();
        return;
      }
      if (ev.key === "=" || ev.key === "+" || ev.key === "-") {
        ev.preventDefault();
        this.zoomBy(ev.key === "-" ? 1 / 1.5 : 1.5);
        return;
      }
      if (ev.code === "BracketLeft" || ev.code === "BracketRight") {
        // [ ] move the start, Shift+[ ] the end, by NUDGE_MS.
        ev.preventDefault();
        void this.track(this.nudge(ev.shiftKey ? "end" : "start", ev.code === "BracketLeft" ? -NUDGE_MS : NUDGE_MS));
      } else if (ev.key === "s" || ev.key === "S") {
        ev.preventDefault();
        void this.splitAtPlayhead();
      } else if (ev.key === "m" || ev.key === "M") {
        ev.preventDefault();
        void this.mergeWithNext();
      } else if (ev.key === "Enter" && !ev.shiftKey && playback.isPlaying()) {
        ev.preventDefault();
        this.tap();
      } else if (ev.key === " ") {
        ev.preventDefault();
        this.togglePlay();
      } else if ((ev.key === "Delete" || ev.key === "Backspace") && this.selected !== null) {
        ev.preventDefault();
        if (!this.refuseSelected()) this.askDelete(this.selected);
      } else if (ev.key === "Escape") {
        this.tapFromMs = null;
        this.select(null);
        this.closeConfirm();
      }
    });
  }

  /** The selected segment of this text, from the shared selection. */
  private get selected(): string | null {
    const sel = getSelection();
    return sel !== null && sel.textId === this.text?.id ? sel.segmentId : null;
  }

  private select(id: string | null): void {
    const seg = id === null ? null : this.findSegment(id);
    const textId = this.text?.id;
    this.selfSelecting = true;
    selectSegment(seg === null || textId === undefined ? null : { textId, tierId: seg.tier, segmentId: seg.id });
    this.selfSelecting = false;
    this.closeConfirm();
  }

  /** A selection made elsewhere scrolls into view; one made here never moves the view under a drag. */
  private revealSelected(): void {
    if (this.selfSelecting || this.selected === null) return;
    const seg = this.findSegment(this.selected);
    if (seg === null || seg.startMs === null || seg.endMs === null) return;
    const lane = this.lanes.findIndex((l) => l.tierId === seg.tier);
    if (lane >= 0 && this.laneRoom() > TIER_H) this.setLaneScroll(laneInView(lane, TIER_H, this.laneScroll, this.laneRoom()));
    const v = this.vp();
    const span = visibleSpanMs(v);
    if (seg.startMs >= v.t0Ms && seg.endMs <= v.t0Ms + span) return;
    this.setVp({ ...v, t0Ms: seg.startMs - span * 0.1 });
  }

  private seek(tMs: number): void {
    if (this.info === null) return;
    playback.seek(Math.max(0, Math.min(this.info.durationMs, tMs)));
  }

  private togglePlay(): void {
    if (this.info === null) return;
    playback.toggle();
  }

  // ------------------------------------------------------------- intents

  /** The lane taps write on: the selected segment's, else the utterance track's, else the first. */
  private tapLane(): number {
    const text = this.text;
    if (text === null) return -1;
    const sel = this.selected === null ? null : this.findSegment(this.selected);
    if (sel !== null) {
      const own = timedTrack(sel.tier, text.tiers);
      const i = this.lanes.findIndex((l) => l.tierId === own);
      if (i >= 0) return i;
    }
    const utt = this.lanes.findIndex((l) => text.tiers.some((t) => t.id === l.tierId && t.utterance === true));
    return utt >= 0 ? utt : this.lanes.length > 0 ? 0 : -1;
  }

  /** Enter while playing: the first press marks a start, each later press
   * makes a segment from the last press to now, so a recording is cut by
   * ear as it plays. Edges snap to speech within the usual reach, which
   * makes up for the delay of a key press. Escape forgets the mark. */
  tap(): void {
    if (this.info === null) return;
    const now = playback.currentMs();
    const laneIdx = this.tapLane();
    const lane = this.lanes[laneIdx];
    if (lane === undefined) return;
    const why = this.drawBlock(lane);
    if (why !== null) {
      showToast({ tone: "info", lines: [why] });
      return;
    }
    const from = this.tapFromMs;
    this.tapFromMs = now;
    if (from === null || now <= from) {
      showToast({ tone: "info", lines: [`Marked a start on «${lane.name}». Press Enter at the end of each stretch as it plays; each press makes a segment. Escape stops.`] });
      return;
    }
    void this.track(this.commitCreate(laneIdx, from, now, false));
  }

  private async commitCreate(laneIdx: number, aMs: number, bMs: number, selectIt = true): Promise<void> {
    const text = this.text;
    const lane = this.lanes[laneIdx];
    if (text === null || lane === undefined) return;
    if (Math.abs(bMs - aMs) < MIN_SEGMENT_MS) return;
    const range = this.createRange(laneIdx, aMs, bMs);
    const startMs = Math.round(range.startMs);
    const endMs = Math.round(range.endMs);
    const stack = this.history();
    try {
      const added = await addSegment({ textId: text.id, tierId: lane.tierId, startMs, endMs, content: "" });
      if (added.findings.length > 0) showToast({ tone: "warn", lines: added.findings });
      const ids = [added.id];
      // Undo deletes it only while it is as drawn: typed into or retimed
      // since (anywhere), the undo is refused instead.
      let expect = added.states.map((st) => checkOf(st));
      stack?.push({
        label: "draw segment",
        undo: async () => void (await deleteSegments({ textId: text.id, expect, keepChanged: false })),
        redo: async () => {
          expect = (await restoreSegments({ textId: text.id, segmentIds: ids })).states.map((st) => checkOf(st));
        },
      });
      await reloadTexts();
      await refreshText();
      if (selectIt) this.select(added.id);
      await refreshConflicts();
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
      await refreshText();
    }
  }

  private async commitResize(edge: Edge): Promise<void> {
    const draft = this.resizeDraft;
    const text = this.text;
    if (text === null || draft === null) return;
    const before = this.findSegment(draft.id);
    const was = edge === "start" ? before?.startMs : before?.endMs;
    const now = Math.round(edge === "start" ? draft.startMs : draft.endMs);
    const stack = this.history();
    try {
      const findings = await setSegmentTimes({ textId: text.id, segmentId: draft.id, ...(edge === "start" ? { startMs: now } : { endMs: now }) });
      if (findings.length > 0) showToast({ tone: "warn", lines: findings });
      if (was !== null && was !== undefined) this.rememberRetime(stack, text.id, draft.id, edge, was, now);
      await refreshText();
      await refreshConflicts();
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
      await refreshText();
    } finally {
      // Kept through the refresh so the box does not jump back and forth;
      // dropped either way, so a failed save falls back to the stored times.
      if (this.resizeDraft === draft) this.resizeDraft = null;
    }
  }

  /** One-click confirm, and Undo brings it back (a restore). */
  private askDelete(segId: string): void {
    const label = this.findSegment(segId)?.content ?? "";
    const doDelete = async () => {
      this.closeConfirm();
      const text = this.text;
      if (text === null) return;
      const stack = this.history();
      try {
        const findings = await deleteSegment({ textId: text.id, segmentId: segId });
        if (findings.length > 0) showToast({ tone: "warn", lines: findings });
        const ids = [segId];
        // Redo deletes it again only while it is as the undo brought it back.
        let expect: SegmentCheck[] = [];
        stack?.push({
          label: "delete segment",
          undo: async () => {
            expect = (await restoreSegments({ textId: text.id, segmentIds: ids })).states.map((st) => checkOf(st));
          },
          redo: async () => void (await deleteSegments({ textId: text.id, expect, keepChanged: false })),
        });
        this.select(null);
        await reloadTexts();
        await refreshText();
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      }
    };
    this.confirmBar.replaceChildren(
      h("span", { textContent: label === "" ? "Delete this segment?" : `Delete “${label.slice(0, 40)}”?` }),
      h("button", { className: "danger", textContent: "Delete", onclick: () => void this.track(doDelete()) }),
      h("button", { textContent: "Keep", onclick: () => this.closeConfirm() }),
    );
    this.closeConfirm();
    this.confirmFor = segId;
    this.confirmBar.hidden = false;
    // Listen from the next tick, so the click or key that opened it does not close it.
    setTimeout(() => {
      if (this.confirmFor !== segId) return;
      document.addEventListener("mousedown", this.confirmAway, true);
      document.addEventListener("keydown", this.confirmAway, true);
    }, 0);
  }

  private closeConfirm(): void {
    this.confirmFor = null;
    this.confirmBar.hidden = true;
    this.confirmBar.replaceChildren();
    document.removeEventListener("mousedown", this.confirmAway, true);
    document.removeEventListener("keydown", this.confirmAway, true);
  }

  private laneOf(seg: SegmentRow): Lane | null {
    return this.lanes.find((l) => l.segments.some((s) => s.id === seg.id)) ?? null;
  }

  /** A drawn range, snapped outward to speech edges unless Alt is held. */
  private createRange(laneIdx: number, aMs: number, bMs: number): { startMs: number; endMs: number } {
    const lo = Math.min(aMs, bMs);
    const hi = Math.max(aMs, bMs);
    if (this.altHeld) return { startMs: lo, endMs: hi };
    return snapRange(lo, hi, this.spans, laneBounds(this.lanes[laneIdx]?.segments ?? [], lo, hi));
  }

  // ------------------------------------------------------- undo and redo

  /** This text's undo stack, or null when no text is open. */
  history(): UndoStack | null {
    const s = getState();
    if (s.kind !== "open" || this.text === null) return null;
    return timelineHistory.stack(s.info.projectId, this.text.id);
  }

  /** Run an edit so that undo and redo wait for it (see `inflight`). */
  private track(edit: Promise<void>): Promise<void> {
    this.inflight.add(edit);
    const done = () => void this.inflight.delete(edit);
    edit.then(done, done);
    return edit;
  }

  /** Record an edge move on `stack` (taken before the edit's await, so a
   * text switch meanwhile cannot put it on another text's stack). Its undo
   * writes `was` back only while the edge is still at `now`. */
  private rememberRetime(stack: UndoStack | null, textId: string, segId: string, edge: Edge, was: number, now: number, key: string | null = null): void {
    const write = async (ms: number, expectMs: number) => {
      const expect: SegmentCheck[] = [{ id: segId, deleted: false, ...(edge === "start" ? { startMs: expectMs } : { endMs: expectMs }) }];
      await setSegmentTimes({ textId, segmentId: segId, ...(edge === "start" ? { startMs: ms } : { endMs: ms }), expect });
    };
    stack?.push(edgeEntry("move edge", was, now, write), key);
  }

  private async afterEdit(): Promise<void> {
    await reloadTexts();
    await refreshText();
    await refreshConflicts();
  }

  async undo(): Promise<void> {
    await this.step("undo");
  }

  async redo(): Promise<void> {
    await this.step("redo");
  }

  private async step(which: "undo" | "redo"): Promise<void> {
    const stack = this.history();
    if (stack === null) return;
    // An edit whose command is still running records its entry when it
    // returns; wait for it, so this step takes that edit, not the one before.
    await Promise.all([...this.inflight]);
    const label = which === "undo" ? stack.undoLabel() : stack.redoLabel();
    try {
      if ((which === "undo" ? await stack.undo() : await stack.redo()) === null) return;
      await this.afterEdit();
    } catch (e) {
      showToast({ tone: "warn", lines: [`Did not ${which} ${label ?? "that edit"}: ${errorText(e)}`] });
      await this.afterEdit();
    }
  }

  /** What Split and Merge can do now; the toolbar and the S / M keys both ask this. */
  editRules(): EditRules {
    const id = this.selected;
    const seg = id === null ? null : this.findSegment(id);
    const lane = seg === null ? null : this.laneOf(seg);
    const why = this.laneBlock(lane) ?? (seg === null ? null : this.fixed(seg));
    if (why !== null) return { split: why, merge: why, next: null };
    return editRules(this.info !== null, seg, lane?.segments ?? []);
  }

  /** Cut the selected segment at the playhead; its text stays on the first part. */
  async splitAtPlayhead(): Promise<void> {
    await this.track(this.split());
  }

  private async split(): Promise<void> {
    const text = this.text;
    const rules = this.editRules();
    const seg = this.selected === null ? null : this.findSegment(this.selected);
    if (rules.split !== null) {
      showToast({ tone: "info", lines: [rules.split] });
      return;
    }
    if (text === null || seg === null || seg.startMs === null || seg.endMs === null) return;
    const at = Math.round(playback.currentMs());
    if (!(at > seg.startMs + MIN_SEGMENT_MS / 2 && at < seg.endMs - MIN_SEGMENT_MS / 2)) {
      showToast({ tone: "info", lines: ["Put the playhead inside the selected segment (click the waveform), then split."] });
      return;
    }
    const stack = this.history();
    const first = seg.id;
    try {
      const added = await splitSegment({ textId: text.id, segmentId: first, atMs: at });
      warnFindings(added.findings);
      const second = added.id;
      // Undo merges the parts back while the new part is untouched (empty,
      // no words, same times) and the cut is where it was; the merge then
      // changes no text. Redo takes them apart again in one txn.
      let [a, b] = added.states;
      if (a === undefined || b === undefined) throw new Error("the split did not report both parts");
      let mergedEnd: number | null = null;
      stack?.push({
        label: "split",
        undo: async () => {
          const r = await mergeSegments({ textId: text.id, firstId: first, secondId: second, expect: [checkOf(a!, ["deleted", "endMs"]), checkOf(b!)] });
          mergedEnd = r.states[0]?.endMs ?? null;
        },
        redo: async () => {
          const cut = a!.endMs;
          if (mergedEnd === null || cut === null) throw new Error("nothing to split again");
          const expect: SegmentCheck[] = [{ id: first, deleted: false, endMs: mergedEnd }, { id: second, deleted: true }];
          const r = await unmergeSegments({ textId: text.id, firstId: first, secondId: second, firstEndMs: cut, firstContent: null, expect });
          [a, b] = r.states;
        },
      });
      await this.afterEdit();
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
      await refreshText();
    }
  }

  /** Join the selected segment with the next timed one on its track. */
  async mergeWithNext(): Promise<void> {
    await this.track(this.merge());
  }

  private async merge(): Promise<void> {
    const text = this.text;
    // Only timed neighbours: the core merges in time order and has no place for an untimed one.
    const rules = this.editRules();
    const seg = this.selected === null ? null : this.findSegment(this.selected);
    if (rules.merge !== null) {
      showToast({ tone: "info", lines: [rules.merge] });
      return;
    }
    if (text === null || seg === null || rules.next === null) return;
    const stack = this.history();
    const [first, second] = [seg.id, rules.next];
    try {
      const r = await mergeSegments({ textId: text.id, firstId: first, secondId: second });
      warnFindings(r.findings);
      // The first part as it was (from the backend, not the possibly stale
      // view), and both parts after each step, for the checks.
      const was = r.before[0];
      let [a, b] = r.states;
      if (was === undefined || was.endMs === null || a === undefined || b === undefined) throw new Error("the merge did not report both parts");
      const wasEnd = was.endMs;
      stack?.push({
        label: "merge",
        undo: async () => {
          const expect = [checkOf(a!, ["deleted", "endMs", "content"]), { id: second, deleted: true }];
          const u = await unmergeSegments({ textId: text.id, firstId: first, secondId: second, firstEndMs: wasEnd, firstContent: was.content, expect });
          [a, b] = u.states;
        },
        redo: async () => {
          const m = await mergeSegments({ textId: text.id, firstId: first, secondId: second, expect: [checkOf(a!, ["deleted", "endMs", "content"]), checkOf(b!)] });
          [a, b] = m.states;
        },
      });
      await this.afterEdit();
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
      await refreshText();
    }
  }

  /** Move one edge of the selected segment by `deltaMs` (keyboard). Quick
   * repeats on one edge undo as one step. */
  private async nudge(edge: Edge, deltaMs: number): Promise<void> {
    const text = this.text;
    const id = this.selected;
    const seg = id === null ? null : this.findSegment(id);
    if (this.nudging || text === null || seg === null || seg.startMs === null || seg.endMs === null) return;
    if (this.refuseSelected()) return;
    const still = this.fixed(seg);
    if (still !== null) {
      showToast({ tone: "info", lines: [still] });
      return;
    }
    const was = edge === "start" ? seg.startMs : seg.endMs;
    const now =
      edge === "start" ? Math.max(0, Math.min(seg.startMs + deltaMs, seg.endMs - MIN_SEGMENT_MS)) : Math.max(seg.startMs + MIN_SEGMENT_MS, seg.endMs + deltaMs);
    if (now === was) return;
    this.nudging = true;
    const stack = this.history();
    try {
      warnFindings(await setSegmentTimes({ textId: text.id, segmentId: seg.id, ...(edge === "start" ? { startMs: now } : { endMs: now }) }));
      this.rememberRetime(stack, text.id, seg.id, edge, was, now, `${seg.id}:${edge}`);
      await refreshText();
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
    } finally {
      this.nudging = false;
    }
  }

  /**
   * One segment per stretch of speech in `source`'s recording, on the
   * selected segment's track (else the utterance track), leaving stretches
   * the person already covered alone. Undo takes them all back.
   */
  async autoSegment(source: string, granularity: Granularity): Promise<void> {
    await this.track(this.autoSegmentNow(source, granularity));
  }

  private async autoSegmentNow(source: string, granularity: Granularity): Promise<void> {
    const text = this.text;
    if (text === null) return;
    const sel = this.selected === null ? null : this.findSegment(this.selected);
    // No selection: null, and the session picks the utterance tier it uses everywhere.
    const tierId = sel === null ? null : timedTrack(sel.tier, text.tiers);
    const target = this.lanes.find((l) => (tierId !== null ? l.tierId === tierId : text.tiers.some((t) => t.id === l.tierId && t.utterance === true)));
    const why = this.drawBlock(target);
    if (why !== null) {
      showToast({ tone: "info", lines: [why] });
      return;
    }
    const stack = this.history();
    try {
      const out = await autoSegment({ textId: text.id, source, tierId, granularity });
      if (out.ids.length === 0) {
        showToast({ tone: "info", lines: [out.skipped > 0 ? "Every stretch of speech already has a segment." : "No speech was found in this recording."] });
        return;
      }
      const ids = out.ids;
      // Undo deletes the segments still as Auto-segment made them; any
      // typed into, retimed or broken into words since (anywhere) stay, and
      // a toast says how many. Redo brings back what the undo took.
      let live = out.states.map((st) => checkOf(st));
      let taken: string[] = [];
      const entry: UndoEntry = {
        label: "auto-segment",
        undo: async () => {
          const r = await deleteSegments({ textId: text.id, expect: live, keepChanged: true });
          if (r.deleted.length === 0) throw new Error("every segment it made was edited since, so none was taken back.");
          taken = r.deleted;
          if (r.kept.length > 0) {
            const [d, k] = [r.deleted.length, r.kept.length];
            showToast({ tone: "info", lines: [`Took back ${d} segment${d === 1 ? "" : "s"}; kept ${k} edited since, so that work is not lost.`] });
          }
        },
        redo: async () => {
          live = (await restoreSegments({ textId: text.id, segmentIds: taken })).states.map((st) => checkOf(st));
        },
      };
      stack?.push(entry);
      await this.afterEdit();
      showToast({
        tone: "info",
        lines: [
          `Added ${ids.length} segment${ids.length === 1 ? "" : "s"}.` +
            (out.skipped > 0 ? ` ${out.skipped} stretch${out.skipped === 1 ? " was" : "es were"} already covered and left alone.` : ""),
          ...out.findings,
        ],
        action: {
          label: "Undo",
          run: () => {
            if (stack !== null && stack === this.history() && stack.isNewest(entry)) void this.undo();
            else showToast({ tone: "info", lines: ["Later edits came after it; use Undo on the timeline to step back to it."] });
          },
        },
      });
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
      await refreshText();
    }
  }

  /**
   * Time a typed transcription roughly: the selected segment's track (else
   * the utterance track), which has no times yet, laid over the recording's
   * stretches of speech by sentence length. Undo takes the times away.
   */
  async roughTime(source: string): Promise<void> {
    await this.track(this.roughTimeNow(source));
  }

  private async roughTimeNow(source: string): Promise<void> {
    const text = this.text;
    if (text === null) return;
    const sel = this.selected === null ? null : this.findSegment(this.selected);
    const tierId = sel === null ? null : timedTrack(sel.tier, text.tiers);
    const target = this.lanes.find((l) => (tierId !== null ? l.tierId === tierId : text.tiers.some((t) => t.id === l.tierId && t.utterance === true)));
    const why = this.drawBlock(target);
    if (why !== null) {
      showToast({ tone: "info", lines: [why] });
      return;
    }
    const stack = this.history();
    try {
      let out = await roughTime({ textId: text.id, source, tierId });
      const timesOf = () => out.states.map((st) => checkOf(st, ["startMs", "endMs"]));
      const entry: UndoEntry = {
        label: "rough timing",
        undo: async () => {
          await roughUntime({ textId: text.id, expect: timesOf() });
        },
        redo: async () => {
          out = await roughTime({ textId: text.id, source, tierId: out.tier });
        },
      };
      stack?.push(entry);
      await this.afterEdit();
      showToast({
        tone: "info",
        lines: roughLines(out),
        action: {
          label: "Undo",
          run: () => {
            if (stack !== null && stack === this.history() && stack.isNewest(entry)) void this.undo();
            else showToast({ tone: "info", lines: ["Later edits came after it; use Undo on the timeline to step back to it."] });
          },
        },
      });
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
    }
  }

  /** Stretches of speech the edit track has no segment over (none until the spans arrive). */
  speechGaps(): readonly (readonly [number, number])[] {
    const target = this.editTrack();
    if (target === null || this.spans.length === 0) return [];
    const lane = this.lanes.find((l) => l.tierId === target.id);
    return uncovered(inside(this.spans, this.text?.span ?? null), lane?.segments ?? []);
  }

  /** Show and play the next stretch of speech the edit track has no segment over. */
  goToNextGap(): void {
    const gap = nextGap(this.speechGaps(), playback.currentMs());
    if (gap === null) return;
    this.select(null);
    this.seekTo(gap[0]);
    playback.playRange(gap[0], gap[1]);
  }

  /** The track a whole-track edit works on: the selected segment's, else the utterance track. */
  editTrack(): { id: string; name: string } | null {
    const text = this.text;
    if (text === null) return null;
    const sel = this.selected === null ? null : this.findSegment(this.selected);
    const own = sel === null ? null : timedTrack(sel.tier, text.tiers);
    const tier = own !== null ? text.tiers.find((t) => t.id === own) : text.tiers.find((t) => t.utterance === true);
    return tier === undefined ? null : { id: tier.id, name: tier.name };
  }

  /** Move every timed segment of the edit track by `deltaMs`; Undo moves them back. */
  async shiftTimes(deltaMs: number): Promise<void> {
    await this.track(this.shiftTimesNow(deltaMs));
  }

  private async shiftTimesNow(deltaMs: number): Promise<void> {
    const text = this.text;
    const target = this.editTrack();
    if (text === null || target === null) return;
    const why = this.drawBlock(this.lanes.find((l) => l.tierId === target.id));
    if (why !== null) {
      showToast({ tone: "info", lines: [why] });
      return;
    }
    const stack = this.history();
    try {
      let out = await shiftTrack({ textId: text.id, tierId: target.id, deltaMs, expect: [] });
      const timesOf = () => out.states.map((st) => checkOf(st, ["startMs", "endMs"]));
      const entry: UndoEntry = {
        label: "shift times",
        undo: async () => {
          out = await shiftTrack({ textId: text.id, tierId: target.id, deltaMs: -deltaMs, expect: timesOf() });
        },
        redo: async () => {
          out = await shiftTrack({ textId: text.id, tierId: target.id, deltaMs, expect: timesOf() });
        },
      };
      stack?.push(entry);
      await this.afterEdit();
      showToast({
        tone: "info",
        lines: [`Moved ${out.sentences === 1 ? "1 segment" : `${out.sentences} segments`} of «${out.tierName}» ${deltaMs > 0 ? "later" : "earlier"} by ${Math.abs(deltaMs)} ms.`],
        action: {
          label: "Undo",
          run: () => {
            if (stack !== null && stack === this.history() && stack.isNewest(entry)) void this.undo();
            else showToast({ tone: "info", lines: ["Later edits came after it; use Undo on the timeline to step back to it."] });
          },
        },
      });
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
    }
  }

  private findSegment(id: string): Placed | null {
    for (const lane of this.lanes) {
      for (const seg of lane.segments) if (seg.id === id) return seg;
    }
    return null;
  }

  // -------------------------------------------------------- content edit

  private openEditor(seg: Placed, laneIdx: number): void {
    if (seg.startMs === null || seg.endMs === null) return;
    const v = this.vp();
    const x0 = Math.max(0, timeToX(v, seg.startMs));
    const x1 = Math.min(v.widthPx, timeToX(v, seg.endMs));
    this.editing = seg;
    const box = this.editBox;
    box.value = seg.content;
    box.style.left = `${x0}px`;
    box.style.top = `${RULER_H + WAVE_H + laneIdx * TIER_H + 8 - this.laneScroll}px`;
    box.style.width = `${Math.max(120, x1 - x0)}px`;
    box.hidden = false;
    box.focus();
    box.select();
    box.onkeydown = (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        this.closeEditor(true);
      } else if (ev.key === "Escape") {
        // Kept here: the timeline's own Escape would deselect the segment.
        ev.stopPropagation();
        this.closeEditor(false);
      }
    };
    box.onblur = () => this.closeEditor(true);
  }

  /** A new annotation on a dependent track, under the segment it belongs to. */
  private async addUnder(host: string, tierId: string, content: string): Promise<void> {
    const text = this.text;
    if (text === null) return;
    const stack = this.history();
    try {
      const id = await addTranslation({ textId: text.id, tierId, segmentId: host, content });
      let expect: SegmentCheck[] = [{ id, deleted: false, content }];
      stack?.push({
        label: "new annotation",
        undo: async () => void (await deleteSegments({ textId: text.id, expect, keepChanged: false })),
        redo: async () => {
          expect = (await restoreSegments({ textId: text.id, segmentIds: [id] })).states.map((st) => checkOf(st));
        },
      });
      await this.afterEdit();
      this.select(id);
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
      await refreshText();
    }
  }

  private closeEditor(save: boolean): void {
    const seg = this.editing;
    if (seg === null) return;
    this.editing = null;
    const value = this.editBox.value;
    this.editBox.onblur = null;
    this.editBox.hidden = true;
    const text = this.text;
    if (!save || text === null || value === seg.content) return;
    if (seg.id === "") {
      if (seg.parent && value.trim() !== "") void this.track(this.addUnder(seg.parent, seg.tier, value.trim()));
      return;
    }
    const was = seg.content;
    seg.content = value;
    const stack = this.history();
    void this.track((async () => {
      try {
        const result = await editSegmentContent({ textId: text.id, segmentId: seg.id, content: value, base: was });
        // Each way writes only over the text the other way left: typed
        // over since (Transcribe, another device), the step is refused.
        let shown = result.content;
        const write = async (content: string) => {
          shown = (await editSegmentContent({ textId: text.id, segmentId: seg.id, content, expect: [{ id: seg.id, deleted: false, content: shown }] })).content;
        };
        stack?.push({ label: "text edit", undo: () => write(was), redo: () => write(value) });
        // The merged value can differ when another device's edit folded in.
        seg.content = result.content;
        if (result.findings.length > 0) showToast({ tone: "warn", lines: result.findings });
        await refreshConflicts();
        await refreshText();
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
        await refreshText();
      }
    })());
  }
}
