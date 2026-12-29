// The canvas timeline (TONGUES-UI build order step 2): waveform + tier
// lanes + segment editing. The canvas work lives in ../timeline/view.ts;
// this file is the panel chrome around it: source picker, import, the
// tier gutter, the editing buttons (Auto-segment, Split, Merge, Undo, Redo)
// and the perf toggle.
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { addTier, errorText, peopleCommand, setTier, setTierSpeaker, importMedia, linkRecording, listSources, measureTrack, peaksInfo, saveClips, saveDocument, splitMoves, type SourceRow, type TierTemplate } from "../api";
import { clipsLines, measuredLines, trackToMeasure } from "../measure/logic";
import { emptyState, h } from "../dom";
import { praatControls } from "../praat/control";
import { attempt, dataGeneration, getSelection, getState, mediaSource, refreshText, reloadTexts, showToast, takeWantedMedia } from "../store";
import { parseGranularity } from "../timeline/edit-rules";
import { gapsLabel } from "../timeline/gaps";
import { nextTitle, splitNote } from "../timeline/split-text";
import { RULER_H, TimelineView, WAVE_H, TIER_H, timelineHistory } from "../timeline/view";
import { clock } from "../timeline/tracks";
import { CARD_TYPE, cardDrag, isCardDrag } from "../media/logic";
import { ICONS, type IconName } from "../timeline/icons";
import * as playback from "../playback";
import { menuButton } from "../menu";
import type { PanelDef, PanelView } from "./panel";
import { provide } from "../palette/registry";
import type { Command } from "../palette/logic";

const TEMPLATES: TierTemplate[] = ["transcription", "translation", "notes", "custom"];
/** Auto-segment's last granularity on this machine. */
const GRANULARITY_KEY = "wugs.timeline.autoSegmentBy";

export const timelinePanel: PanelDef = {
  title: "Timeline",
  create(): PanelView {
    const el = h("div", { className: "panel panel-timeline" });
    // A media bin card dropped here is picked for the text on screen (docs/design/EDITOR.md).
    const carries = (e: DragEvent) => isCardDrag(cardDrag.active(), [...(e.dataTransfer?.types ?? [])]);
    el.addEventListener("dragover", (e) => {
      if (!carries(e) || getState().kind !== "open" || view === null) return;
      e.preventDefault();
      if (e.dataTransfer !== null) e.dataTransfer.dropEffect = "link";
      el.classList.add("is-drop-target");
    });
    el.addEventListener("dragleave", (e) => {
      if (e.relatedTarget === null || !el.contains(e.relatedTarget as Node)) el.classList.remove("is-drop-target");
    });
    el.addEventListener("drop", (e) => {
      el.classList.remove("is-drop-target");
      // The window's guard ran first (capture) and let this through only for a
      // live card drag, then ended the drag: here the type is enough.
      if (!(e.dataTransfer?.types.includes(CARD_TYPE) ?? false) || view === null) return;
      e.preventDefault();
      const id = e.dataTransfer?.getData(CARD_TYPE) ?? "";
      if (sources.some((x) => x.id === id)) void pickSource(id);
    });
    let view: TimelineView | null = null;
    let sources: SourceRow[] = [];
    let selectedSource: string | null = null;
    let lastSlice = "";
    let lastText = "";
    let lastTextId = "";
    let seenMedia: string | null = null;
    let lastGeneration = -1;
    let lastProject = "";

    const sourcePicker = h("select", { className: "tl-sources", title: "The recording behind this timeline" });
    sourcePicker.onchange = () => void pickSource(sourcePicker.value || null);
    const importButton = h("button", { textContent: "Import audio…", title: "Add a recording to this project (WAV, M4A, MP3, FLAC, Ogg, AIFF; compressed files are decoded to WAV)" });
    const perfButton = h("button", { textContent: "Perf", title: "Show frame times and strip-cache hits on the canvas" });
    const praat = praatControls(() => {
      const s = getState();
      if (s.kind !== "open" || s.text === null || view === null) return null;
      const sel = getSelection();
      const seg = sel !== null && sel.textId === s.text.id ? s.text.segments.find((x) => x.id === sel.segmentId) ?? null : null;
      return { textId: s.text.id, sourceId: selectedSource, selected: seg, visible: view.visibleRange() };
    }, () => view?.analysis ?? null);
    const autoButton = h("button", {
      textContent: "Auto-segment",
      title: "Add a segment for each stretch of speech in this recording (on the selected segment's track, else the utterance track). Segments you drew are left alone; Undo takes them all back.",
    });
    const byPicker = h(
      "select",
      { className: "tl-auto-by", title: "Auto-segment makes one segment per utterance (split at real pauses) or per word (split at short pauses too)" },
      h("option", { value: "utterance", textContent: "by utterance" }),
      h("option", { value: "word", textContent: "by word" }),
    );
    byPicker.value = parseGranularity(localStorage.getItem(GRANULARITY_KEY));
    byPicker.onchange = () => localStorage.setItem(GRANULARITY_KEY, byPicker.value);
    const ROUGH_TITLE =
      "For a transcription typed before it was timed: place the sentences of the selected segment's track (else the utterance track) over the stretches of speech in this recording, by their length. A first guess to correct by ear; Undo takes the times away.";
    const roughButton = h("button", { textContent: "Time typed sentences", title: ROUGH_TITLE });
    const gapButton = h("button", { className: "tl-gap", textContent: "No gaps", title: "Gaps are stretches of speech in the recording that the track (the selected segment's, else the utterance track) has no segment over. This shows and plays the next one, so nothing said is left out: draw a segment over it, or press Enter while it plays." });
    gapButton.onclick = () => view?.goToNextGap();
    const shiftButton = h("button", { textContent: "Shift times…", title: "Move every timed segment of a track earlier or later by the same amount: for a recording trimmed or re-exported with an offset" });
    const shiftInput = h("input", { type: "number", step: "10", value: "0", className: "tl-shift-ms", ariaLabel: "Milliseconds to move by (negative is earlier)" });
    const shiftWhat = h("span", { className: "tl-shift-what" });
    const shiftGo = h("button", { textContent: "Move" });
    const shiftClose = h("button", { textContent: "Cancel" });
    const shiftRow = h("div", { className: "tl-shift" }, shiftWhat, shiftInput, h("span", { textContent: "ms (negative moves earlier)" }), shiftGo, shiftClose);
    shiftRow.hidden = true;
    const openShift = () => {
      const t = view?.editTrack() ?? null;
      if (t === null) return;
      shiftWhat.textContent = `Move every segment of «${t.name}» by`;
      shiftRow.hidden = false;
      shiftInput.select();
      shiftInput.focus();
    };
    shiftButton.onclick = () => (shiftRow.hidden ? openShift() : (shiftRow.hidden = true));
    shiftClose.onclick = () => (shiftRow.hidden = true);
    const runShift = () => {
      const ms = Number(shiftInput.value);
      if (!Number.isFinite(ms) || ms === 0 || view === null) return;
      shiftRow.hidden = true;
      void view.shiftTimes(Math.round(ms));
    };
    shiftGo.onclick = runShift;
    shiftInput.onkeydown = (ev: KeyboardEvent) => {
      if (ev.key === "Enter") runShift();
      else if (ev.key === "Escape") shiftRow.hidden = true;
    };
    const SPLIT_TEXT_TITLE = "Several stories or sittings in one recording: put the playhead where the next one begins, and the rest becomes a text of its own. The recording is not cut or copied.";
    const textButton = h("button", { textContent: "Split into texts…", title: SPLIT_TEXT_TITLE });
    const textNote = h("span", { className: "tl-shift-what" });
    const textName = h("input", { className: "tl-text-name", maxLength: 300, ariaLabel: "Title of the new text" });
    const textGo = h("button", { textContent: "Split", className: "primary" });
    const textClose = h("button", { textContent: "Cancel" });
    const textRow = h("div", { className: "tl-split-text" }, textNote, textName, textGo, textClose);
    textRow.hidden = true;
    let textAt = 0;
    const openTextSplit = async () => {
      const s = getState();
      const where = view?.splitTextAt() ?? null;
      if (where === null || s.kind !== "open" || s.text === null) return;
      if (where.why !== null) {
        showToast({ tone: "info", lines: [where.why] });
        return;
      }
      const text = s.text;
      try {
        const n = await splitMoves({ textId: text.id, atMs: where.atMs });
        const now = getState();
        if (now.kind !== "open" || now.text?.id !== text.id) return;
        if (n > 0 && n === now.text.segments.filter((x) => !x.parent).length) {
          showToast({ tone: "info", lines: ["Every segment of this text starts after the playhead, so it would be left empty. Move the playhead to where the next text begins."] });
          return;
        }
        textAt = where.atMs;
        textNote.textContent = splitNote(textAt, n);
        textName.value = nextTitle(text.title, now.texts.map((t) => t.title));
        textRow.hidden = false;
        textName.select();
        textName.focus();
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      }
    };
    textButton.onclick = () => (textRow.hidden ? void openTextSplit() : (textRow.hidden = true));
    textClose.onclick = () => (textRow.hidden = true);
    const runTextSplit = () => {
      if (view === null || textName.value.trim() === "") return;
      textRow.hidden = true;
      void view.splitIntoTexts(textAt, textName.value);
    };
    textGo.onclick = runTextSplit;
    textName.onkeydown = (ev: KeyboardEvent) => {
      if (ev.key === "Enter") runTextSplit();
      else if (ev.key === "Escape") textRow.hidden = true;
    };
    const SPLIT_TITLE = "Cut the selected segment at the playhead (S). Its text stays on the first part.";
    const MERGE_TITLE = "Join the selected segment with the next one on its track (M).";
    const splitButton = h("button", { textContent: "Split", title: SPLIT_TITLE });
    const mergeButton = h("button", { textContent: "Merge with next", title: MERGE_TITLE });
    const undoButton = h("button", { textContent: "Undo", title: "Undo (Ctrl+Z)" });
    const redoButton = h("button", { textContent: "Redo", title: "Redo (Ctrl+Shift+Z or Ctrl+Y)" });
    const editTools = h("span", { className: "tl-edit-tools", title: "Drawn and dragged edges snap to where speech starts and ends; hold Alt to place them freely. [ ] nudge the start, Shift+[ ] the end." }, autoButton, byPicker, gapButton, splitButton, mergeButton, undoButton, redoButton);
    const spectroButton = h("button", { textContent: "Spectrogram", title: "Show the recording's spectrogram under the waveform (0–5000 Hz, darker where louder), made by wugs itself, a minute of view at a time" });
    spectroButton.setAttribute("aria-pressed", "false");
    const bandPicker = h(
      "select",
      { className: "tl-band", title: "Broadband shows formants as dark bands (vowels, consonants); narrowband shows the voice's harmonics as lines (pitch, tone, intonation)" },
      h("option", { value: "broad", textContent: "Broadband" }),
      h("option", { value: "narrow", textContent: "Narrowband" }),
    );
    bandPicker.setAttribute("aria-label", "Spectrogram band");
    bandPicker.hidden = true;
    const MEASURE_TITLE = "Measure every segment of the selected segment's track (else the utterance track): duration, pitch, intensity and formants, saved as a CSV table for R or a spreadsheet";
    const measureButton = h("button", { textContent: "Measure…", title: MEASURE_TITLE });
    const CLIPS_TITLE = "Save every timed segment of that track as its own sound file, named after its transcription, with a clips.csv list of them (for Praat scripts, stimulus lists, flash cards or sharing)";
    const clipsButton = h("button", { textContent: "Save clips…", title: CLIPS_TITLE });
    const pictureButton = h("button", { textContent: "Save picture…", title: "Save what the Timeline shows (waveform, spectrogram and curves that are on, and the tracks) as a PNG picture for a paper or a handout" });
    // The tools of a day's work stay in reach; the ones used once a recording
    // are a click away, so the toolbar leaves the tracks their room.
    const asItem = (b: HTMLButtonElement) => ({ label: b.textContent ?? "", title: b.title, disabled: b.disabled, run: () => b.click() });
    const more = menuButton(
      "More",
      () => [
        asItem(textButton),
        asItem(roughButton),
        asItem(shiftButton),
        "separator",
        asItem(measureButton),
        asItem(clipsButton),
        asItem(pictureButton),
        "separator",
        { ...asItem(perfButton), checked: view?.showPerf ?? false },
      ],
      { className: "tl-more", floating: true, title: "Split into texts, time typed sentences, shift times, measure, save clips or a picture" },
    );
    // A tool at work says so where it was started.
    const slow = [roughButton, measureButton, clipsButton];
    const sayBusy = () => {
      const at = slow.find((b) => b.dataset.busy === "1");
      more.querySelector("button")!.firstChild!.textContent = at?.textContent ?? "More";
    };
    const busyWatch = new MutationObserver(sayBusy);
    for (const b of slow) busyWatch.observe(b, { attributes: true, childList: true, characterData: true, subtree: true });
    const toolbar = h("div", { className: "tl-toolbar" }, sourcePicker, importButton, editTools, spectroButton, bandPicker, praat.element, more);

    const updateEditButtons = () => {
      const stack = view?.history() ?? null;
      undoButton.disabled = stack === null || !stack.canUndo();
      redoButton.disabled = stack === null || !stack.canRedo();
      undoButton.title = stack?.undoLabel() != null ? `Undo ${stack.undoLabel()} (Ctrl+Z)` : "Undo (Ctrl+Z)";
      redoButton.title = stack?.redoLabel() != null ? `Redo ${stack.redoLabel()} (Ctrl+Shift+Z or Ctrl+Y)` : "Redo (Ctrl+Shift+Z or Ctrl+Y)";
      autoButton.disabled = autoButton.dataset.busy === "1" || view === null || selectedSource === null;
      const s = getState();
      const sel = getSelection();
      const track = s.kind === "open" && s.text !== null ? trackToMeasure(s.text.tiers, s.text.segments, sel?.segmentId ?? null) : null;
      measureButton.disabled = measureButton.dataset.busy === "1" || view === null || selectedSource === null || track === null;
      measureButton.title =
        selectedSource === null ? `${MEASURE_TITLE}. Load a recording first.` : track === null ? `${MEASURE_TITLE}. No track has timed segments yet.` : `${MEASURE_TITLE}. Now: «${track.name}».`;
      clipsButton.disabled = clipsButton.dataset.busy === "1" || view === null || selectedSource === null || track === null;
      clipsButton.title =
        selectedSource === null ? `${CLIPS_TITLE}. Load a recording first.` : track === null ? `${CLIPS_TITLE}. No track has timed segments yet.` : `${CLIPS_TITLE}. Now: «${track.name}».`;
      syncSpectro();
      byPicker.disabled = autoButton.disabled;
      const gaps = view?.speechGaps() ?? [];
      gapButton.textContent = gapsLabel(gaps);
      gapButton.disabled = gaps.length === 0;
      roughButton.disabled = roughButton.dataset.busy === "1" || view === null || selectedSource === null;
      roughButton.title = selectedSource === null ? `${ROUGH_TITLE} Load a recording first.` : ROUGH_TITLE;
      // The same rule as the S and M keys; the title says why when disabled.
      const rules = view?.editRules() ?? { split: "Open a text first.", merge: "Open a text first.", next: null };
      splitButton.disabled = rules.split !== null;
      splitButton.title = rules.split === null ? SPLIT_TITLE : `${SPLIT_TITLE} ${rules.split}`;
      mergeButton.disabled = rules.merge !== null;
      mergeButton.title = rules.merge === null ? MERGE_TITLE : `${MERGE_TITLE} ${rules.merge}`;
    };
    timelineHistory.onChange = updateEditButtons;
    undoButton.onclick = () => void view?.undo();
    redoButton.onclick = () => void view?.redo();
    splitButton.onclick = () => void view?.splitAtPlayhead();
    mergeButton.onclick = () => void view?.mergeWithNext();
    autoButton.onclick = () => {
      const source = selectedSource;
      if (view === null || source === null) return;
      autoButton.dataset.busy = "1";
      autoButton.textContent = "Finding speech…";
      updateEditButtons();
      void view.autoSegment(source, parseGranularity(byPicker.value)).finally(() => {
        autoButton.dataset.busy = "";
        autoButton.textContent = "Auto-segment";
        updateEditButtons();
      });
    };
    roughButton.onclick = () => {
      const source = selectedSource;
      if (view === null || source === null) return;
      roughButton.dataset.busy = "1";
      roughButton.textContent = "Placing sentences…";
      updateEditButtons();
      void view.roughTime(source).finally(() => {
        roughButton.dataset.busy = "";
        roughButton.textContent = "Time typed sentences";
        updateEditButtons();
      });
    };
    measureButton.onclick = () => {
      const s = getState();
      const source = selectedSource;
      if (s.kind !== "open" || s.text === null || source === null) return;
      const track = trackToMeasure(s.text.tiers, s.text.segments, getSelection()?.segmentId ?? null);
      if (track === null) return;
      const textId = s.text.id;
      void attempt(async () => {
        const folder = await pickFile({ directory: true, title: `Where should the measurements of «${track.name}» go?` });
        if (typeof folder !== "string") return;
        measureButton.dataset.busy = "1";
        measureButton.textContent = "Measuring…";
        updateEditButtons();
        try {
          const report = await measureTrack({ textId, tierId: track.id, source, folder });
          showToast({ tone: report.unvoiced > 0 || report.untimed > 0 ? "warn" : "info", lines: measuredLines(track.name, report) });
        } finally {
          measureButton.dataset.busy = "";
          measureButton.textContent = "Measure…";
          updateEditButtons();
        }
      });
    };
    pictureButton.onclick = () => {
      const s = getState();
      if (s.kind !== "open" || s.text === null || view === null) return;
      const png = view.picture();
      if (png === null) return;
      const title = `${s.text.title} at ${clock(playback.currentMs()).replace(/:/gu, ".")}`;
      void (async () => {
        const folder = await pickFile({ directory: true, title: "Where should the picture go?" });
        if (typeof folder !== "string") return;
        try {
          const r = await saveDocument({ folder, title, extension: "png", contents: png });
          showToast({ tone: "info", lines: [`Saved the picture as ${r.path}.`] });
        } catch (e) {
          showToast({ tone: "error", lines: [errorText(e)] });
        }
      })();
    };
    clipsButton.onclick = () => {
      const s = getState();
      const source = selectedSource;
      if (s.kind !== "open" || s.text === null || source === null) return;
      const track = trackToMeasure(s.text.tiers, s.text.segments, getSelection()?.segmentId ?? null);
      if (track === null) return;
      const textId = s.text.id;
      void attempt(async () => {
        const folder = await pickFile({ directory: true, title: `Where should the clips of «${track.name}» go?` });
        if (typeof folder !== "string") return;
        clipsButton.dataset.busy = "1";
        clipsButton.textContent = "Saving clips…";
        updateEditButtons();
        try {
          const report = await saveClips({ textId, tierId: track.id, source, folder });
          showToast({ tone: report.untimed > 0 ? "warn" : "info", lines: clipsLines(track.name, report) });
        } finally {
          clipsButton.dataset.busy = "";
          clipsButton.textContent = "Save clips…";
          updateEditButtons();
        }
      });
    };
    // Transport (docs/design/EDITOR.md): play, the clock, and zoom, laid
    // out the way video editors put them along the top of a timeline.
    const playButton = iconButton("play", "Play (Space)");
    const startButton = iconButton("start", "Go to start (Home)");
    const endButton = iconButton("end", "Go to end (End)");
    const clockNow = h("span", { className: "tl-clock-now", textContent: "0:00.0" });
    const clockTotal = h("span", { className: "tl-clock-total", textContent: "0:00.0" });
    const clockBox = h("span", { className: "tl-clock", title: "Playhead and length. J steps back, K stops, L plays." }, clockNow, " / ", clockTotal);
    const zoomOut = h("button", { className: "tl-zoom-step", textContent: "−", title: "Zoom out (-)", ariaLabel: "Zoom out" });
    const zoomSlider = h("input", { className: "tl-zoom", type: "range", min: "0", max: "1000", step: "1", value: "0", title: "Zoom" });
    zoomSlider.setAttribute("aria-label", "Zoom");
    const zoomIn = h("button", { className: "tl-zoom-step", textContent: "+", title: "Zoom in (+)", ariaLabel: "Zoom in" });
    const fitButton = h("button", { textContent: "Fit", title: "Show the whole recording, or this text's own part of it (Shift+Z)" });
    const transport = h(
      "div",
      { className: "tl-transport" },
      h("span", { className: "tl-transport-play" }, startButton, playButton, endButton, clockBox, playback.rateSelect()),
      h("span", { className: "tl-transport-zoom" }, zoomOut, zoomSlider, zoomIn, fitButton),
    );
    playButton.onclick = () => view?.playPause();
    startButton.onclick = () => view?.seekTo(0);
    endButton.onclick = () => view?.seekTo(view.durationMs());
    zoomOut.onclick = () => view?.zoomBy(1 / 1.5);
    zoomIn.onclick = () => view?.zoomBy(1.5);
    fitButton.onclick = () => view?.fit();
    zoomSlider.oninput = () => view?.setZoomSlider(Number(zoomSlider.value));
    // Let go, the slider follows the wheel and keys again.
    zoomSlider.onchange = () => zoomSlider.blur();

    // The clock, play icon and slider follow the view every frame, so a
    // wheel zoom or another panel's playback shows here too.
    let shown = { playing: false, now: "", total: "", zoom: -1, hasRecording: true };
    let tick = 0;
    function follow(): void {
      tick = requestAnimationFrame(follow);
      if (view === null) return;
      const hasRecording = view.hasRecording();
      const playing = hasRecording && playback.isPlaying();
      const now = clock(hasRecording ? playback.currentMs() : 0);
      const total = clock(view.durationMs());
      const zoom = view.zoomSlider();
      if (playing !== shown.playing) {
        playButton.innerHTML = ICONS[playing ? "pause" : "play"];
        playButton.title = playing ? "Pause (Space)" : "Play (Space)";
        playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
      }
      if (hasRecording !== shown.hasRecording) {
        for (const b of [playButton, startButton, endButton]) b.disabled = !hasRecording;
      }
      if (now !== shown.now) clockNow.textContent = now;
      if (total !== shown.total) clockTotal.textContent = total;
      if (zoom !== shown.zoom && document.activeElement !== zoomSlider) zoomSlider.value = String(zoom);
      shown = { playing, now, total, zoom, hasRecording };
    }

    // The Timeline's actions in the command palette, while the panel is open.
    const needsProject = () => (getState().kind === "open" ? null : "Open a project first");
    const needsView = () => needsProject() ?? (view === null ? "Open a text on the Timeline first" : null);
    /** A toolbar button's own state: the palette never offers what the button would not do. */
    const asButton = (b: HTMLButtonElement) => () => needsView() ?? (b.disabled ? b.title || "Not available right now" : null);
    const needsRecording = () => needsView() ?? (view?.hasRecording() === true ? null : "Load a recording first");
    const timelineCommands = (): Command[] => [
      { id: "timeline:play", title: "Play or pause", group: "Timeline", keys: "Space", words: ["listen", "audio"], disabled: needsRecording, run: () => view?.playPause() },
      { id: "timeline:fit", title: "Fit the whole recording", group: "Timeline", keys: "Shift+Z", words: ["zoom", "overview"], disabled: needsView, run: () => view?.fit() },
      { id: "timeline:zoom-in", title: "Zoom in", group: "Timeline", keys: "+", disabled: needsView, run: () => view?.zoomBy(1.5) },
      { id: "timeline:zoom-out", title: "Zoom out", group: "Timeline", keys: "-", disabled: needsView, run: () => view?.zoomBy(1 / 1.5) },
      { id: "timeline:start", title: "Go to the start", group: "Timeline", keys: "Home", disabled: needsRecording, run: () => view?.seekTo(0) },
      { id: "timeline:split", title: "Split at the playhead", group: "Timeline", keys: "S", words: ["cut"], disabled: () => needsView() ?? view?.editRules().split ?? null, run: () => void view?.splitAtPlayhead() },
      { id: "timeline:merge", title: "Merge with the next segment", group: "Timeline", keys: "M", words: ["join", "combine"], disabled: () => needsView() ?? view?.editRules().merge ?? null, run: () => void view?.mergeWithNext() },
      { id: "timeline:split-text", title: "Split the recording into two texts at the playhead", group: "Timeline", words: ["cut", "story", "stories", "new text", "blade", "divide"], disabled: () => needsView() ?? view?.splitTextAt().why ?? null, run: () => void openTextSplit() },
      { id: "timeline:track", title: "Rename a track or set its language", group: "Timeline", words: ["track name", "tier", "language code", "speaker"], disabled: () => (view === null || view.editTrack() === null ? "Open a text first." : null), run: () => { const t = view?.editTrack(); if (t) editTrack(t.id); } },
      { id: "timeline:gap", title: "Go to the next speech with no segment", group: "Timeline", words: ["gap", "untranscribed", "missed", "skipped"], disabled: () => ((view?.speechGaps().length ?? 0) === 0 ? "No speech is left without a segment on this track." : null), run: () => view?.goToNextGap() },
      { id: "timeline:shift", title: "Shift a track's times earlier or later", group: "Timeline", words: ["offset", "move all", "sync", "delay"], disabled: () => (view === null || view.editTrack() === null ? "Open a text first." : null), run: () => openShift() },
      { id: "timeline:rough", title: "Time typed sentences against the recording", group: "Timeline", words: ["align", "untimed", "transcript", "rough", "sentences"], disabled: () => needsRecording() ?? asButton(roughButton)(), run: () => roughButton.click() },
      { id: "timeline:auto", title: "Auto-segment the recording", group: "Timeline", words: ["detect", "speech", "segments", "automatic"], disabled: () => needsRecording() ?? asButton(autoButton)(), run: () => autoButton.click() },
      { id: "timeline:undo", title: "Undo a timeline edit", group: "Timeline", keys: "Ctrl+Z", disabled: () => needsView() ?? (undoButton.disabled ? "Nothing to undo" : null), run: () => void view?.undo() },
      { id: "timeline:redo", title: "Redo a timeline edit", group: "Timeline", keys: "Ctrl+Shift+Z", disabled: () => needsView() ?? (redoButton.disabled ? "Nothing to redo" : null), run: () => void view?.redo() },
      { id: "timeline:measure", title: "Measure a track: pitch, intensity, formants…", group: "Timeline", words: ["phonetics", "vowel", "formant", "pitch", "f0", "csv", "duration", "acoustic"], disabled: () => needsRecording() ?? asButton(measureButton)(), run: () => measureButton.click() },
      { id: "timeline:picture", title: "Save the Timeline as a picture…", group: "Timeline", words: ["figure", "png", "image", "waveform", "spectrogram", "paper", "screenshot", "praat picture"], disabled: () => needsView(), run: () => pictureButton.click() },
      { id: "timeline:clips", title: "Save a track's segments as sound files…", group: "Timeline", words: ["clips", "wav", "extract", "intervals", "stimuli", "audio", "export", "cut"], disabled: () => needsRecording() ?? asButton(clipsButton)(), run: () => clipsButton.click() },
      { id: "timeline:import", title: "Import audio…", group: "Timeline", words: ["recording", "wav", "mp3", "m4a"], disabled: () => needsView() ?? (importButton.disabled ? "An import is running" : null), run: () => importButton.click() },
    ];
    const unprovide = provide("timeline", timelineCommands);

    const gutter = h("div", { className: "tl-gutter" });
    // The track headers scroll with the tracks; the recording's stays.
    const headers = h("div", { className: "tl-gutter-lanes" });
    const gutterLanes = h("div", { className: "tl-gutter-window" }, headers);
    gutterLanes.style.top = `${RULER_H + WAVE_H}px`;
    gutterLanes.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      view?.scrollLanes(ev.deltaY);
    }, { passive: false });
    const body = h("div", { className: "tl-body" });
    const main = h("div", { className: "tl-main" }, gutter, body);

    const syncSpectro = () => {
      const on = view?.spectrogram.enabled() ?? false;
      spectroButton.classList.toggle("active", on);
      spectroButton.setAttribute("aria-pressed", String(on));
      spectroButton.disabled = view === null || selectedSource === null;
      bandPicker.hidden = !on;
      bandPicker.value = view?.spectrogram.isNarrow() ? "narrow" : "broad";
    };
    bandPicker.onchange = () => {
      view?.spectrogram.setNarrow(bandPicker.value === "narrow");
    };
    spectroButton.onclick = () => {
      if (view === null) return;
      view.spectrogram.toggle();
      syncSpectro();
    };

    perfButton.onclick = () => {
      if (view !== null) {
        view.showPerf = !view.showPerf;
        perfButton.classList.toggle("active", view.showPerf);
      }
    };

    importButton.onclick = () => {
      void attempt(async () => {
        const path = await pickFile({
          title: "Import a recording",
          filters: [
            { name: "Audio (WAV, M4A, MP3, FLAC, Ogg, AIFF)", extensions: ["wav", "m4a", "mp4", "aac", "mp3", "flac", "ogg", "oga", "aif", "aiff"] },
            { name: "All files", extensions: ["*"] },
          ],
        });
        if (typeof path !== "string") return;
        importButton.disabled = true;
        try {
          const row = await importMedia({ path });
          await refreshSources();
          await pickSource(row.id);
        } finally {
          importButton.disabled = false;
        }
      });
    };

    async function refreshSources(): Promise<void> {
      sources = (await listSources()).filter((s) => s.kind === "audio" && s.hasMedia);
      sourcePicker.replaceChildren(
        h("option", { value: "", textContent: sources.length === 0 ? "No recordings yet" : "Pick a recording…" }),
        ...sources.map((s) => h("option", { value: s.id, textContent: s.label || s.id })),
      );
      if (selectedSource !== null && sources.some((s) => s.id === selectedSource)) {
        sourcePicker.value = selectedSource;
      } else if (selectedSource !== null) {
        selectedSource = null;
        view?.setMedia(null, null);
      }
      const wanted = takeWantedMedia(sources.map((s) => s.id));
      if (wanted !== null) {
        // A recording dropped while a text is open is picked for it, like Import.
        await pickSource(wanted);
        return;
      }
      // One recording, nothing picked, and no other text's: load it without a click.
      const only = sources.length === 1 ? sources[0] : undefined;
      const st = getState();
      const elsewhere = st.kind === "open" && st.texts.some((t) => t.recording === only?.id && t.id !== st.text?.id);
      if (selectedSource === null && only !== undefined && !elsewhere) await loadSource(only.id);
    }

    /** The person chose this recording for the text on screen: the text
     * remembers it, so every panel can play its segments (roadmap 72). The
     * text is the one on screen when they chose, even if the load is slow. */
    async function pickSource(sourceId: string | null): Promise<void> {
      const before = getState();
      const textId = before.kind === "open" ? (before.text?.id ?? null) : null;
      const previous = before.kind === "open" ? (before.texts.find((t) => t.id === textId)?.recording ?? null) : null;
      // The recording already loaded is not loaded again (a reload would re-fit the view).
      const loaded = sourceId === selectedSource && sourceId !== null && mediaSource() === sourceId ? true : await loadSource(sourceId);
      const s = getState();
      // Linked only once it really loaded here: audio that is not on this computer is not linked.
      if (!loaded || s.kind !== "open" || textId === null || s.text?.id !== textId || sourceId === null || previous === sourceId) return;
      await attempt(async () => {
        await linkRecording({ textId, sourceId });
        await reloadTexts();
      });
      // A text with no access level of its own shares like its recording
      // (DATA-MODEL §4): say so when the pick changes that.
      const level = (id: string | null) => (id === null ? null : (sources.find((x) => x.id === id)?.access ?? null)) ?? "open";
      if (level(previous) !== level(sourceId)) {
        showToast({ tone: "warn", lines: [`This text now shares like its recording: ${level(sourceId)}. A level set on the text itself still wins.`] });
      }
    }

    /** Only the newest load lands: a slow one overtaken by another is dropped. */
    let loadSeq = 0;

    /** Load a recording (or none); true when it is the one now loaded. */
    async function loadSource(sourceId: string | null): Promise<boolean> {
      const mine = ++loadSeq;
      selectedSource = sourceId;
      if (view === null) return false;
      if (sourceId === null) {
        view.setMedia(null, null);
        return false;
      }
      let ok = false;
      await attempt(async () => {
        const info = await peaksInfo({ sourceId });
        if (mine === loadSeq) {
          view?.setMedia(info, sourceId);
          ok = true;
        }
      });
      if (mine !== loadSeq) return false;
      sourcePicker.value = sourceId;
      praat.refresh();
      updateEditButtons();
      return ok;
    }

    function addTrackControl(): HTMLElement {
      const holder = h("div", { className: "tl-add-track" });
      const menu = h(
        "select",
        { title: "Add a track (a tier) to this project" },
        h("option", { value: "", textContent: "Add track…" }),
        ...TEMPLATES.map((t) => h("option", { value: t, textContent: t })),
      );
      const create = (template: TierTemplate, name: string | null) =>
        void attempt(async () => {
          await addTier({ template, name });
          await refreshText();
        });
      menu.onchange = () => {
        const template = menu.value as TierTemplate | "";
        menu.value = "";
        if (template === "") return;
        if (template !== "custom") {
          create(template, null);
          return;
        }
        // A custom track needs a name; script dialogs are unreliable
        // across webviews, so ask inline.
        const nameInput = h("input", { placeholder: "Track name" });
        nameInput.onkeydown = (ev) => {
          if (ev.key === "Enter" && nameInput.value.trim() !== "") create("custom", nameInput.value.trim());
          else if (ev.key === "Escape") holder.replaceChildren(menu);
        };
        holder.replaceChildren(nameInput);
        nameInput.focus();
      };
      holder.replaceChildren(menu);
      return holder;
    }

    function placed(className: string, top: number, height: number | null, ...children: (Node | string | null)[]): HTMLDivElement {
      const div = h("div", { className }, ...children);
      div.style.top = `${top}px`;
      if (height !== null) div.style.height = `${height}px`;
      return div;
    }

    /** A row under the transport for a track's name and language. */
    const trackRow = h("div", { className: "tl-track-row" });
    trackRow.hidden = true;

    /** A track's name and language as fields: Enter or Save writes them. */
    function editTrack(tierId: string): void {
      const s = getState();
      const tier = s.kind === "open" ? s.text?.tiers.find((t) => t.id === tierId) : undefined;
      const name = h("input", { value: tier?.name ?? "", ariaLabel: "Track name", className: "tl-edit-name" });
      const lang = h("input", { value: tier?.language ?? "", placeholder: "language (en, es, tpi…)", ariaLabel: "The language this track is in: a code such as en, or a Glottocode", className: "tl-edit-lang", size: 10 });
      const speaker = h("select", { className: "tl-edit-speaker", ariaLabel: "Who speaks on this track (People panel)" }, h("option", { value: "", textContent: "no one named" }));
      const was = tier?.speaker ?? "";
      peopleCommand("people_view").then(
        (v) => {
          for (const p of v.people.filter((p) => !p.deleted)) speaker.append(h("option", { value: p.id, textContent: p.name }));
          speaker.value = was;
        },
        () => {},
      );
      const close = () => {
        trackRow.hidden = true;
        trackRow.replaceChildren();
      };
      const save = () => {
        void setTier({ tierId, name: name.value, language: lang.value })
          .then(() => (speaker.value === was ? null : setTierSpeaker({ tierId, person: speaker.value === "" ? null : speaker.value })))
          .then(
          async () => {
            close();
            await refreshText();
          },
          (e) => showToast({ tone: "error", lines: [errorText(e)] }),
        );
      };
      for (const input of [name, lang]) {
        input.onkeydown = (ev: KeyboardEvent) => {
          if (ev.key === "Enter" && !ev.isComposing) save();
          else if (ev.key === "Escape") close();
        };
      }
      trackRow.replaceChildren(
        h("span", { textContent: "Track name" }),
        name,
        h("span", { textContent: "in the language" }),
        lang,
        h("span", { textContent: "spoken by" }),
        speaker,
        h("button", { type: "button", textContent: "Save", onclick: save }),
        h("button", { type: "button", textContent: "Cancel", onclick: close }),
        h("span", { className: "note", textContent: "The language is what exports name this track's text by (TEI, CoNLL-U, the parallel corpus, CLDF). The speaker is someone in the People panel; their details (such as sex) go with the speech dataset." }),
      );
      trackRow.hidden = false;
      name.focus();
      name.select();
    }

    /** Track headers: a name and its toggles, like a video editor's track header. */
    function drawGutter(): void {
      if (view === null) return;
      const v = view;
      const rows = v.trackRows();
      // Toggling redraws the headers: keep keyboard focus on the same toggle.
      const focused = (document.activeElement as HTMLElement | null)?.dataset?.key;
      const muteButton = toggleButton("mute", v.muted, "muted", "sound", "Mute the recording", () => v.toggleMute());
      gutter.replaceChildren(
        placed("tl-gutter-wave", RULER_H, WAVE_H, h("span", { className: "tl-track-name", textContent: "Recording" }), h("span", { className: "tl-track-toggles" }, muteButton)),
        gutterLanes,
      );
      headers.replaceChildren(
        ...rows.map((row, i) => {
          const tierId = row.tierId;
          const toggles =
            tierId === null
              ? null
              : h(
                  "span",
                  { className: "tl-track-toggles" },
                  toggleButton(`lock:${tierId}`, row.locked, "lock", "unlock", `Lock ${row.name}`, () => v.toggleTrack(tierId, "locked")),
                  toggleButton(`hide:${tierId}`, row.hidden, "eyeOff", "eye", `Hide ${row.name}`, () => v.toggleTrack(tierId, "hidden")),
                );
          const nameEl = h("span", { className: "tl-track-name", textContent: row.name, title: `${row.name}: double-click to rename it or say what language it is in` });
          if (tierId !== null) nameEl.ondblclick = () => editTrack(tierId);
          const div = placed("tl-gutter-tier", i * TIER_H, TIER_H, nameEl, toggles);
          div.classList.toggle("is-hidden", row.hidden);
          div.classList.toggle("is-locked", row.locked);
          return div;
        }),
        placed("tl-gutter-add", rows.length * TIER_H + 6, null, addTrackControl()),
      );
      if (focused !== undefined) gutter.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();
    }

    const render = () => {
      const s = getState();
      const slice = s.kind === "open" ? `${s.info.projectId}|${s.text?.id ?? ""}` : "closed";
      if (s.kind === "closed") {
        if (slice !== lastSlice) {
          view?.dispose();
          view = null;
          cancelAnimationFrame(tick);
          selectedSource = null;
          el.replaceChildren(
            emptyState(
              "No project open",
              "Enter your researcher id, then open a project folder or create a new one. A second device can join from the Devices panel.",
              "The wug is waiting for its first recording.",
            ),
          );
        }
        lastSlice = slice;
        return;
      }
      if (s.text === null) {
        if (slice !== lastSlice) {
          view?.dispose();
          view = null;
          cancelAnimationFrame(tick);
          el.replaceChildren(
            emptyState(
              "Timeline",
              s.texts.length === 0 ? "Create a text to start transcribing." : "Select a text to see it on the timeline.",
              "The wug flew over an empty valley.",
            ),
          );
        }
        lastSlice = slice;
        return;
      }
      if (view === null) {
        view = new TimelineView();
        view.analysis.onChange = () => praat.refresh();
        view.spectrogram.onChange = () => {
          syncSpectro();
          showToast({ tone: "error", lines: ["The spectrogram could not be made; see the note on the timeline."] });
        };
        view.onEditStateChange = updateEditButtons;
        view.onTracksChange = drawGutter;
        // A new view starts at its first track, wherever the last one was.
        headers.style.transform = "";
        view.onLaneScroll = (px) => (headers.style.transform = px === 0 ? "" : `translateY(${-px}px)`);
        body.replaceChildren(view.element);
        el.replaceChildren(toolbar, transport, shiftRow, textRow, trackRow, praat.review, main);
        cancelAnimationFrame(tick);
        tick = requestAnimationFrame(follow);
        lastText = "";
        lastProject = "";
      }
      if (lastProject !== s.info.projectId) {
        // Another project's recordings are meaningless here.
        lastProject = s.info.projectId;
        selectedSource = null;
        view.setMedia(null, null);
        lastGeneration = dataGeneration();
        void refreshSources();
      } else if (lastGeneration !== dataGeneration()) {
        lastGeneration = dataGeneration();
        void refreshSources();
      }
      // A recording asked for from the media bin (a card's Use, a double-click).
      if (sources.length > 0) {
        const asked = takeWantedMedia(sources.map((x) => x.id));
        if (asked !== null) void pickSource(asked);
      }
      // A text opens with the recording it was transcribed from; a text
      // with none drops a recording that belongs to another text (the wrong
      // audio is worse than none). The Timeline also follows a recording
      // another panel loaded to play a segment, only when that changed since
      // the last look, so its own slow loads never chase each other.
      const linked = s.texts.find((t) => t.id === s.text?.id)?.recording ?? null;
      const media = mediaSource();
      const mediaMoved = media !== seenMedia;
      seenMedia = media;
      if (s.text.id !== lastTextId) {
        lastTextId = s.text.id;
        const textId = s.text.id;
        const othersOwn = selectedSource !== null && s.texts.some((t) => t.recording === selectedSource && t.id !== textId);
        if (linked !== null && linked !== selectedSource) void loadSource(linked);
        else if (linked === null && othersOwn) void loadSource(null);
      } else if (mediaMoved && media !== null && media !== selectedSource) {
        void loadSource(media);
      }
      const textStamp = `${s.text.id}|${JSON.stringify(s.text.tiers)}|${JSON.stringify(s.text.segments)}`;
      if (textStamp !== lastText) {
        lastText = textStamp;
        view.setText(s.text);
        drawGutter();
      }
      lastSlice = slice;
      praat.refresh();
      updateEditButtons();
    };

    return {
      element: el,
      render,
      dispose: () => {
        unprovide();
        cancelAnimationFrame(tick);
        view?.dispose();
        view = null;
      },
    };
  },
};

function iconButton(icon: IconName, title: string): HTMLButtonElement {
  const b = h("button", { className: "tl-icon", title });
  b.innerHTML = ICONS[icon];
  b.setAttribute("aria-label", title.replace(/ \(.*\)$/, ""));
  return b;
}

/** A track toggle: one fixed name, its state in aria-pressed and the icon. */
function toggleButton(key: string, on: boolean, onIcon: IconName, offIcon: IconName, title: string, act: () => void): HTMLButtonElement {
  const b = iconButton(on ? onIcon : offIcon, title);
  b.dataset.key = key;
  b.classList.add("tl-track-toggle");
  b.setAttribute("aria-pressed", String(on));
  // Keep focus on the timeline, so its keys keep working after a click.
  b.onmousedown = (ev) => ev.preventDefault();
  b.onclick = act;
  return b;
}
