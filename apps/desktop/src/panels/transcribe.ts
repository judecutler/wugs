// The transcription loop (TONGUES-UI build order step 3): one tier's
// segments in time order, the selected one editable in place. Enter saves
// and plays the next, so hearing and typing never leave the keyboard.
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { convertFileSrc } from "@tauri-apps/api/core";
import { cropStyle, type FacsimileView } from "../facsimile/logic";
import { assistSuggest, characterInventory, editSegmentContent, errorText, facsimileView, projectLanguage, saveDocument, setTypingShortcuts, soundWords, type SegmentRow, type TierRow } from "../api";
import { suggestable, tint, tintTitle } from "../assist/logic";
import { emptyState, h } from "../dom";
import * as playback from "../playback";
import { hear, playButton, recordingForShown } from "../hear/hear";
import { activeKit, capability, dataGeneration, getSelection, getState, refreshConflicts, refreshText, selectSegment, showToast, subscribeSelection } from "../store";
import { IPA_GROUPS, projectGroup, type IpaGroup } from "../transcribe/ipa";
import { countWords, didYouMean, spellIndex, type SpellIndex } from "../checks/spelling";
import { forms, tokenize } from "../gloss/tokenizer";
import { matchCase, replaceWord } from "../transcribe/spell";
import { accept, addWord, complete, completionIndex, wordAt, type CompletionIndex } from "../transcribe/complete";
import { EXAMPLE_TABLE, keymanId, keymanSource, parseShortcuts, shortcutsLine } from "../transcribe/shortcuts";
import { loadShortcuts, rememberShortcuts, shortcutCount, shortcutTable, typeWithShortcuts } from "../typing";
import { createFieldController, type FieldController } from "../transcribe/field";
import { preview as xsampaPreview, xsampaToIpa, XSAMPA_KEY } from "../transcribe/xsampa";
import { createComposition, defaultTier, emptyLabel, formatRange, insertAtCaret, keyAction, neighbor, nextEmpty, renderWindow, tierSegments } from "../transcribe/logic";
import type { PanelDef, PanelView } from "./panel";

/** Rows drawn at once. A text tier rarely has more; beyond this the list follows the selection. */
const WINDOW_ROWS = 200;
const PALETTE_KEY = "wugs.ipa-palette";

/** Whether Transcribe plays each segment over and over, on this computer. */
const LOOP_KEY = "wugs.transcribe.loop";

export const transcribePanel: PanelDef = {
  title: "Transcribe",
  create(): PanelView {
    const el = h("div", { className: "panel panel-transcribe" });
    const tierSelect = h("select", { className: "tx-tier", title: "The track being transcribed. It follows the Timeline: selecting a segment there switches to its track." });
    const hint = h("span", { className: "tx-hint" });
    const paletteToggle = h("button", { textContent: "IPA", title: "Show or hide the IPA symbol palette" });
    const keys = h("span", { className: "tx-keys", textContent: "Enter next · Shift+Enter back · Tab replay · Esc revert · → completes", title: "Tab replays the segment, so it stays in the field. Shift+Tab leaves the field. Ctrl/Cmd+Enter also replays. → at the end of the line writes the word offered beside the field." });
    const xsampaToggle = h("button", { textContent: "X-SAMPA", title: "Type IPA on a plain keyboard in X-SAMPA (S for ʃ, N for ŋ, t_h for tʰ, r\\ for ɹ): what you type is turned into IPA when the segment is saved, with a preview beside it" });
    let xsampa = localStorage.getItem(XSAMPA_KEY) === "on";
    const showXsampa = () => {
      xsampaToggle.classList.toggle("active", xsampa);
      xsampaToggle.setAttribute("aria-pressed", String(xsampa));
    };
    showXsampa();
    const loopToggle = h("button", { type: "button", textContent: "Loop", title: "Play each segment over and over, with a short pause between, until you move on (Enter, Shift+Enter) or pause it" });
    let looping = localStorage.getItem(LOOP_KEY) === "on";
    const showLoop = () => {
      loopToggle.classList.toggle("active", looping);
      loopToggle.setAttribute("aria-pressed", String(looping));
    };
    showLoop();
    const shortcutsToggle = h("button", { type: "button", textContent: "Shortcuts…", title: "Typing shortcuts for this project's letters, such as ;n for ŋ, the same for everyone on the project" });
    const emptyButton = h("button", { type: "button", className: "tx-next-empty", textContent: "Next empty", title: "Go to the next segment with nothing written in it yet, and play it (Ctrl+E)" });
    emptyButton.onclick = () => goEmpty();
    const toolbar = h("div", { className: "tx-toolbar" }, tierSelect, emptyButton, paletteToggle, xsampaToggle, shortcutsToggle, playback.rateSelect(), loopToggle, keys, hint);
    /** The project's typing shortcuts (`src/typing.ts`), shared with the other panels. */
    const shortcutsBox = h("div", { className: "tx-shortcuts" });
    shortcutsBox.hidden = true;
    const drawShortcuts = (): void => {
      const area = h("textarea", { className: "tx-shortcuts-table", spellcheck: false, rows: 8, value: shortcutTable(), placeholder: EXAMPLE_TABLE });
      area.setAttribute("aria-label", "Typing shortcuts: what you type, a space, and what it becomes, a line each");
      const problems = h("p", { className: "note" });
      const show = () => {
        const parsed = parseShortcuts(area.value);
        problems.textContent = parsed.problems.join(" ");
        problems.hidden = parsed.problems.length === 0;
      };
      area.oninput = show;
      show();
      const save = h("button", {
        type: "button",
        textContent: "Save",
        onclick: () =>
          void setTypingShortcuts({ table: area.value }).then(
            (t) => {
              rememberShortcuts(t);
              drawShortcuts();
              showToast({ tone: "info", lines: [shortcutsLine(shortcutCount())] });
            },
            (e) => showToast({ tone: "error", lines: [errorText(e)] }),
          ),
      });
      const keyman = h("button", {
        type: "button",
        textContent: "Make a Keyman keyboard…",
        title: "Save the saved shortcuts as a Keyman keyboard source (.kmn), so the same letters type the same way in Word, the browser and on phones",
        disabled: shortcutCount() === 0,
        onclick: () =>
          void (async () => {
            const lang = await projectLanguage().catch(() => null);
            const name = lang?.name ?? "";
            const { source, left } = keymanSource(parseShortcuts(shortcutTable()).shortcuts, name);
            const folder = await pickFile({ directory: true, title: "Where should the keyboard go?" });
            if (typeof folder !== "string") return;
            try {
              const r = await saveDocument({ folder, title: keymanId(name), extension: "kmn", contents: source });
              const lines = [`Saved the keyboard as ${r.path}. Open it in Keyman Developer and build it to install it anywhere Keyman runs.`];
              if (left.length > 0) lines.push(`Left out, as their last character is not on a keyboard: ${left.map((s) => s.from).join(", ")}.`);
              showToast({ tone: left.length > 0 ? "warn" : "info", lines });
            } catch (e) {
              showToast({ tone: "error", lines: [errorText(e)] });
            }
          })(),
      });
      const example =
        shortcutTable().trim() === ""
          ? h("button", { type: "button", textContent: "Start from an example", onclick: () => { area.value = EXAMPLE_TABLE; show(); area.focus(); } })
          : null;
      shortcutsBox.replaceChildren(
        h("p", { className: "note", textContent: `${shortcutsLine(shortcutCount())} A line each: what you type, a space, and what it becomes. It changes as soon as the last character is typed, wherever the language is typed: transcriptions, breakdowns, headwords and elicited words.` }),
        area,
        problems,
        h("div", { className: "tx-shortcuts-actions" }, save, keyman, example),
      );
    };
    shortcutsToggle.onclick = () => {
      shortcutsBox.hidden = !shortcutsBox.hidden;
      shortcutsToggle.classList.toggle("active", !shortcutsBox.hidden);
      if (!shortcutsBox.hidden) {
        drawShortcuts();
        shortcutsBox.querySelector("textarea")?.focus();
      }
    };
    const list = h("div", { className: "tx-list" });
    const palette = h("div", { className: "tx-palette" });
    const field = typeWithShortcuts(h("input", { className: "tx-field", spellcheck: false, title: "Enter: save, next and play. Shift+Enter: previous. Tab or Ctrl/Cmd+Enter: replay. Esc: revert. Shift+Tab leaves the field." }));

    const selTime = h("span", { className: "tx-time" });
    const selBadge = h("span", { className: "tx-unsaved", title: "The last save failed. Press Enter to retry." });
    const suggestButton = h("button", { type: "button", className: "tx-suggest", textContent: "Suggest", title: "Fill this empty segment with the phones a speech model hears (choose the model in Speech assist)." });
    /** The selected segment's row. It stays in the list across redraws so the field is never detached mid-composition. */
    const selPlay = playButton("Play this segment (Tab in the field)", () => play(ctl?.segmentId != null ? stored(ctl.segmentId) : undefined, false));
    /** The IPA X-SAMPA will save, while the field holds something it changes. */
    const xsampaHint = h("span", { className: "tx-xsampa", ariaLive: "polite" });
    const updateXsampaHint = () => {
      xsampaHint.textContent = xsampa ? xsampaPreview(field.value) : "";
    };
    /** "Did you mean …?" for a word near a common one in the project (Checks' Spellings to check, as you type). */
    const spellHint = h("button", { type: "button", className: "tx-spell" });
    spellHint.onmousedown = (ev) => ev.preventDefault();
    spellHint.hidden = true;
    let spelling: SpellIndex | null = null;
    let spellFor = "";
    let spellTimer: number | undefined;
    /** The last word counts only once the person pauses or moves past it, so a half-typed word is not flagged. */
    const updateSpellHint = (typing = false): void => {
      window.clearTimeout(spellTimer);
      const words = tokenize(field.value);
      const done = !typing || /[\s\p{P}]$/u.test(field.value) ? words : words.slice(0, -1);
      let offer: { typed: string; word: string; count: number } | null = null;
      if (spelling !== null) {
        for (const w of done) {
          const m = didYouMean(spelling, w.form);
          if (m !== null) {
            offer = { typed: w.form, word: m.word, count: m.count };
            break;
          }
        }
      }
      if (offer === null) {
        spellHint.hidden = true;
        spellHint.onclick = null;
      } else {
        const o = offer;
        const shown = matchCase(o.typed, o.word);
        spellHint.hidden = false;
        spellHint.textContent = `${o.typed} → ${shown}?`;
        spellHint.title = `«${shown}» is used ${o.count} times in this project and «${o.typed}» hardly at all. Click to write «${shown}» instead.`;
        spellHint.onclick = () => {
          if (ctl?.segmentId == null) return;
          const v = replaceWord(field.value, o.typed, shown);
          field.value = v;
          ctl.type(v);
          field.focus();
          updateHints();
        };
      }
      if (typing && done.length < words.length) spellTimer = window.setTimeout(() => updateSpellHint(false), 700);
    };
    /** The commonest project word the one being typed starts, taken with → at the end of the line or a click. */
    const completeHint = h("button", { type: "button", className: "tx-complete" });
    completeHint.onmousedown = (ev) => ev.preventDefault();
    completeHint.hidden = true;
    let completions: CompletionIndex | null = null;
    let offered: string | null = null;
    const takeCompletion = (): boolean => {
      if (offered === null || ctl?.segmentId == null) return false;
      const caret = field.selectionEnd ?? field.value.length;
      const r = accept(field.value, caret, offered);
      field.value = r.text;
      field.setSelectionRange(r.caret, r.caret);
      ctl.type(r.text);
      updateHints();
      return true;
    };
    completeHint.onclick = () => {
      takeCompletion();
      field.focus();
    };
    const updateCompleteHint = (): void => {
      offered = null;
      const caret = field.selectionEnd ?? field.value.length;
      // Only while the caret ends a word (nothing but space or the end after it).
      const after = field.value.slice(caret);
      const typed = completions === null || !/^(\s|$)/u.test(after) ? "" : wordAt(field.value, caret).word;
      const c = typed === "" || completions === null ? null : complete(completions, typed);
      if (c === null) {
        completeHint.hidden = true;
        return;
      }
      offered = c.word;
      const shown = typed + c.word.slice(typed.length);
      completeHint.hidden = false;
      completeHint.textContent = `${shown} →`;
      completeHint.title = `«${shown}» is used ${c.count} times in this project. Press → at the end of the line, or click, to write it.`;
    };
    const updateHints = (typing = false): void => {
      updateXsampaHint();
      updateSpellHint(typing);
      updateCompleteHint();
    };
    const selRow = h("div", { className: "tx-row selected" }, selPlay, selTime, field, xsampaHint, completeHint, spellHint, suggestButton, selBadge);
    // The selected line's piece of its page image, when it is marked on one
    // (Facsimile): the selected row's first child, so it scrolls with it.
    const selCrop = h("div", { className: "tx-crop" });
    selCrop.setAttribute("role", "img");
    let facs: { key: string; view: FacsimileView | null } = { key: "", view: null };
    const sizes = new Map<string, { width: number; height: number }>();
    /** The crop to show above the selected row, or null; asks for what it lacks and redraws when it comes. */
    function cropFor(textIdNow: string, segmentId: string): HTMLElement | null {
      const key = `${textIdNow}|${dataGeneration()}`;
      if (facs.key !== key) {
        facs = { key, view: null };
        void facsimileView({ text: textIdNow }).then(
          (v) => {
            if (facs.key !== key) return;
            facs = { key, view: v };
            if (v.marked.length > 0) draw(true);
          },
          () => {},
        );
        return null;
      }
      const m = facs.view?.marked.find((x) => x.segment === segmentId);
      const page = m === undefined ? undefined : facs.view?.pages.find((p) => p.source === m.area.source);
      if (m === undefined || !page?.path) return null;
      const url = convertFileSrc(page.path);
      const natural = sizes.get(url);
      if (natural === undefined) {
        const img = new Image();
        img.onload = () => {
          sizes.set(url, { width: img.naturalWidth || 1000, height: img.naturalHeight || 1000 });
          draw(true);
        };
        img.src = url;
        return null;
      }
      const st = cropStyle(m.area, natural);
      selCrop.style.backgroundImage = `url("${url}")`;
      selCrop.style.backgroundSize = st.backgroundSize;
      selCrop.style.backgroundPosition = st.backgroundPosition;
      selCrop.style.aspectRatio = st.aspectRatio;
      selCrop.title = `${page.label}: the line to transcribe`;
      selCrop.setAttribute("aria-label", `The line on ${page.label}`);
      return selCrop;
    }
    let suggesting = false;

    /** Ask whatever powers phone transcription for the selected empty segment. */
    async function suggest() {
      const s = getState();
      const sel = getSelection();
      const phones = capability("phone-transcription");
      const source = recordingForShown();
      if (suggesting || s.kind !== "open" || s.text === null || sel === null || phones?.effective == null || source === null) return;
      suggesting = true;
      suggestButton.disabled = true;
      suggestButton.textContent = "Listening…";
      try {
        const r = await assistSuggest({ text: s.text.id, segment: sel.segmentId, source, expect: phones.effective });
        if (r.notes.length > 0) showToast({ tone: r.content === "" ? "info" : "warn", lines: r.notes });
        await refreshText();
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      } finally {
        suggesting = false;
        suggestButton.textContent = "Suggest";
        draw(true);
      }
    }
    suggestButton.onmousedown = (ev) => ev.preventDefault();
    suggestButton.onclick = () => void suggest();

    let ready = false;
    let tierId: string | null = null;
    let textId = "";
    const controllers = new Map<string, FieldController>();
    let ctl: FieldController | null = null;
    let stamp = "";
    let focusNext = false;
    let moving = false;

    const stored = (id: string): SegmentRow | undefined => {
      const s = getState();
      return s.kind === "open" ? s.text?.segments.find((seg) => seg.id === id) : undefined;
    };

    /** One controller per text, so a draft survives a switch away and back. */
    function controllerFor(id: string): FieldController {
      let c = controllers.get(id);
      if (c === undefined) {
        c = createFieldController({
          edit: async (segmentId, content, base) => {
            const result = await editSegmentContent({ textId: id, segmentId, content, base });
            if (result.findings.length > 0) showToast({ tone: "warn", lines: result.findings });
            return result;
          },
          onFailure: (e) => showToast({ tone: "error", lines: [errorText(e)] }),
          onSettled: async () => {
            try {
              await refreshConflicts();
            } catch (e) {
              showToast({ tone: "error", lines: [errorText(e)] });
            }
            await refreshText();
          },
        });
        controllers.set(id, c);
      }
      return c;
    }

    /** In X-SAMPA mode the field's text becomes IPA as it is saved, so the store only ever holds IPA. */
    const commitField = (): void => {
      if (xsampa && ctl !== null) {
        const ipa = xsampaToIpa(field.value);
        if (ipa !== field.value) {
          field.value = ipa;
          ctl.type(ipa);
        }
        updateHints();
      }
      if (spelling !== null && ctl?.segmentId != null && stored(ctl.segmentId)?.content !== field.value) {
        const words = forms(field.value);
        countWords(spelling, words);
        if (completions !== null) for (const w of words) addWord(completions, w);
      }
      void ctl?.commit();
    };
    xsampaToggle.onmousedown = (ev) => ev.preventDefault();
    loopToggle.onclick = () => {
      looping = !looping;
      localStorage.setItem(LOOP_KEY, looping ? "on" : "off");
      showLoop();
      if (!looping) playback.pause();
      else if (ctl?.segmentId != null) play(stored(ctl.segmentId), false);
    };
    xsampaToggle.onclick = () => {
      xsampa = !xsampa;
      localStorage.setItem(XSAMPA_KEY, xsampa ? "on" : "off");
      showXsampa();
      updateHints();
    };

    function revertField(): void {
      if (ctl === null || ctl.segmentId === null) return;
      ctl.revert(stored(ctl.segmentId)?.content);
      field.value = ctl.value;
      updateHints();
    }

    /** Plays from the text's own recording, loading it if another is loaded (roadmap 72). */
    function play(seg: SegmentRow | undefined, quiet = true): void {
      if (seg?.startMs == null || seg.endMs == null) return;
      void hear({ textId, tierId: seg.tier, segmentId: seg.id, startMs: seg.startMs, endMs: seg.endMs }, false, quiet, looping);
    }

    function go(step: 1 | -1): void {
      const s = getState();
      if (ctl === null || ctl.segmentId === null || s.kind !== "open" || s.text === null || tierId === null) return;
      commitField();
      const next = neighbor(tierSegments(s.text.segments, tierId), ctl.segmentId, step);
      if (next === null) return;
      choose(next);
      play(next);
    }

    /** Saves the field, then selects and plays the next segment on the track with nothing written in it. */
    function goEmpty(): void {
      const s = getState();
      if (s.kind !== "open" || s.text === null || tierId === null) return;
      commitField();
      const next = nextEmpty(tierSegments(s.text.segments, tierId), ctl?.segmentId ?? null);
      if (next === null) return;
      choose(next);
      play(next);
    }

    /** A selection made here keeps focus in the field. */
    function choose(seg: SegmentRow): void {
      focusNext = true;
      selectSegment({ textId, tierId: seg.tier, segmentId: seg.id });
    }

    const composition = createComposition({ set: (cb) => window.setTimeout(cb, 0), clear: (id) => window.clearTimeout(id) });
    field.addEventListener("compositionstart", () => composition.start());
    field.addEventListener("compositionend", () => composition.end());
    field.onkeydown = (ev) => {
      // → at the very end of the line takes the offered word; anywhere else it moves the caret.
      if (ev.key === "ArrowRight" && !ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !composition.active && field.selectionStart === field.value.length && field.selectionEnd === field.value.length && offered !== null) {
        ev.preventDefault();
        takeCompletion();
        return;
      }
      if (ev.key.toLowerCase() === "e" && (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && !composition.active) {
        ev.preventDefault();
        goEmpty();
        return;
      }
      const action = keyAction(ev, composition.active);
      if (action === null) return;
      ev.preventDefault();
      if (action === "commit-next") go(1);
      else if (action === "commit-prev") go(-1);
      else if (action === "revert") revertField();
      else if (ctl?.segmentId != null) play(stored(ctl.segmentId));
    };
    // The offer follows the caret.
    field.onkeyup = (ev) => {
      if (ev.key.startsWith("Arrow") || ev.key === "Home" || ev.key === "End") updateCompleteHint();
    };
    field.addEventListener("click", updateCompleteHint);
    field.oninput = () => {
      ctl?.type(field.value);
      updateHints(true);
      // Typed text is the person's: the machine offer goes until the field is empty again.
      if (field.value.trim() !== "") suggestButton.style.display = "none";
      else draw(true);
    };
    field.onblur = () => {
      if (!moving) commitField();
    };

    function empty(title: string, body: string, caption?: string): void {
      ready = false;
      void ctl?.leave();
      ctl = null;
      stamp = "";
      el.replaceChildren(emptyState(title, body, caption));
    }

    /** The project's own letters (the palette's first row), read once per project. */
    let ownLetters: IpaGroup | null = null;
    let lettersFor = "";
    function loadOwnLetters(projectId: string): void {
      if (projectId !== spellFor) {
        void loadShortcuts(projectId).then(() => {
          if (spellFor === projectId && !shortcutsBox.hidden) drawShortcuts();
        });
        spellFor = projectId;
        spelling = null;
        completions = null;
        soundWords({ tierId: null, textId: null }).then(
          (r) => {
            if (spellFor !== projectId) return;
            spelling = spellIndex(r.words);
            completions = completionIndex(spelling.counts);
            updateSpellHint();
          },
          () => {},
        );
      }
      if (projectId === lettersFor) return;
      lettersFor = projectId;
      ownLetters = null;
      buildPalette();
      characterInventory().then(
        (inv) => {
          if (lettersFor !== projectId) return;
          ownLetters = projectGroup(inv.rows, inv.mainScript);
          buildPalette();
        },
        () => {},
      );
    }

    function buildPalette(): void {
      palette.replaceChildren(
        ...(ownLetters ? [ownLetters, ...IPA_GROUPS] : IPA_GROUPS).map((g) =>
          h(
            "div",
            { className: "tx-group" },
            h("span", { className: "tx-group-label", textContent: g.label }),
            ...g.symbols.map((sym) => {
              const b = h("button", { type: "button", className: "tx-sym", textContent: sym.combining ? `◌${sym.ch}` : sym.ch, title: sym.name });
              // Keep the caret: a click must not take focus from the field.
              b.onmousedown = (ev) => ev.preventDefault();
              b.onclick = () => {
                if (ctl?.segmentId == null) return;
                const end = field.value.length;
                const r = insertAtCaret(field.value, field.selectionStart ?? end, field.selectionEnd ?? end, sym.ch);
                field.value = r.value;
                ctl.type(r.value);
                field.setSelectionRange(r.caret, r.caret);
                field.focus();
              };
              return b;
            }),
          ),
        ),
      );
    }
    buildPalette();
    const showPalette = (on: boolean) => {
      palette.hidden = !on;
      paletteToggle.classList.toggle("active", on);
      localStorage.setItem(PALETTE_KEY, on ? "1" : "0");
    };
    showPalette(localStorage.getItem(PALETTE_KEY) !== "0");
    paletteToggle.onclick = () => showPalette(palette.hidden);

    tierSelect.onchange = () => {
      commitField();
      tierId = tierSelect.value;
      draw(true);
    };

    function fillTiers(tiers: TierRow[]): void {
      tierSelect.replaceChildren(...tiers.map((t) => h("option", { value: t.id, textContent: t.name })));
      if (tierId !== null) tierSelect.value = tierId;
    }

    /** Redraw from the store. `force` redraws even when the tier's segments are unchanged. */
    function draw(force: boolean): void {
      const s = getState();
      if (s.kind === "closed") {
        empty("No project open", "Open a project to transcribe. The Timeline panel shows what it looks like.", "The wug is waiting for its first recording.");
        return;
      }
      loadOwnLetters(s.info.projectId);
      const text = s.text;
      if (text === null) {
        empty("Transcribe", s.texts.length === 0 ? "Create a text, then mark segments on the Timeline." : "Select a text to transcribe it.", "The wug cocked its head and waited.");
        return;
      }
      if (text.tiers.length === 0) {
        empty("No tracks yet", "Draw a segment on the Timeline and the first track appears. Then come back and type what was said.", "The wug is listening.");
        return;
      }
      if (text.id !== textId) {
        void ctl?.leave();
        textId = text.id;
        tierId = null;
        ctl = controllerFor(text.id);
        stamp = "";
      }
      if (tierId === null || !text.tiers.some((t) => t.id === tierId)) {
        tierId = defaultTier(text.tiers)?.id ?? null;
        fillTiers(text.tiers);
      } else if (tierSelect.options.length !== text.tiers.length) fillTiers(text.tiers);
      if (tierId === null) return;

      const c = ctl ?? controllerFor(text.id);
      ctl = c;
      const ordered = tierSegments(text.segments, tierId);
      const sel = getSelection();
      const selId = sel !== null && sel.textId === text.id ? (ordered.find((x) => x.id === sel.segmentId)?.id ?? null) : null;
      const phones = capability("phone-transcription")?.effective ?? null;
      const next = `${tierId}|${selId}|${JSON.stringify(ordered)}|${playback.hasSource()}|${c.unsavedIds().join(",")}|${phones ?? ""}|${recordingForShown() ?? ""}`;
      const hadFocus = document.activeElement === field;

      if (selId === null) {
        void c.leave();
      } else if (c.segmentId !== selId) {
        c.show(selId, ordered.find((x) => x.id === selId)?.content);
      } else {
        c.sync(ordered.find((x) => x.id === selId)?.content);
      }
      if (field.value !== c.value) field.value = c.value;
      updateHints();
      if (!force && ready && next === stamp) return;
      stamp = next;

      // A kit without the Timeline (Scrolls) has nowhere to load one: no hint there.
      const timeline = activeKit()?.tools.includes("timeline") ?? true;
      hint.textContent = recordingForShown() !== null || !timeline ? "" : "Pick this text's recording on the Timeline to hear segments.";
      emptyButton.textContent = emptyLabel(ordered);
      emptyButton.disabled = nextEmpty(ordered, selId) === null;
      const selIndex = selId === null ? 0 : ordered.findIndex((x) => x.id === selId);
      const [from, to] = renderWindow(ordered.length, selIndex, WINDOW_ROWS);
      moving = true;
      const crop = selId === null ? null : cropFor(text.id, selId);
      const rows = ordered.slice(from, to).flatMap((seg): HTMLElement[] => {
        const label = c.label(seg.id, seg.content);
        const machine = seg.machine === null ? "" : ` machine-${tint(seg.machine)}`;
        if (seg.id === selId) {
          selRow.className = (label.unsaved ? "tx-row selected unsaved" : "tx-row selected") + machine;
          selRow.title = seg.machine === null ? "" : tintTitle(seg.machine);
          const offer = phones !== null && recordingForShown() !== null && suggestable(seg) && c.value.trim() === "";
          suggestButton.style.display = offer ? "" : "none";
          suggestButton.disabled = suggesting;
          selTime.textContent = formatRange(seg.startMs, seg.endMs);
          selBadge.textContent = label.unsaved ? "not saved, press Enter to retry" : "";
          if (crop === null) selCrop.remove();
          else if (selCrop.parentNode !== selRow) selRow.prepend(selCrop);
          return [selRow];
        }
        const row = h(
          "div",
          { className: (label.unsaved ? "tx-row unsaved" : "tx-row") + machine, title: seg.machine === null ? "" : tintTitle(seg.machine) },
          playButton("Play this segment", () => play(seg, false)),
          h("span", { className: "tx-time", textContent: formatRange(seg.startMs, seg.endMs) }),
          h("span", { className: "tx-text", textContent: label.text === "" ? "·" : label.text }),
          ...(label.unsaved ? [h("span", { className: "tx-unsaved", textContent: "not saved", title: "The last save failed. Select this segment and press Enter to retry." })] : []),
        );
        row.onmousedown = (ev) => { ev.preventDefault(); choose(seg); };
        return [row];
      });
      const items: HTMLElement[] =
        ordered.length === 0
          ? [emptyState("This track is empty", "Drag across the waveform on the Timeline to mark a segment. It shows up here to type into.", "The wug is listening.")]
          : [...(from > 0 || to < ordered.length ? [h("div", { className: "tx-note", textContent: `Showing ${from + 1}–${to} of ${ordered.length}, around the selection.` })] : []), ...rows];
      const at = items.indexOf(selRow);
      if (at !== -1 && selRow.parentNode === list) {
        // Rebuild the rows around the selected one: moving it would drop focus and cancel an IME composition.
        for (const child of [...list.children]) if (child !== selRow) child.remove();
        selRow.before(...items.slice(0, at));
        selRow.after(...items.slice(at + 1));
      } else {
        list.replaceChildren(...items);
      }
      if (!ready) {
        ready = true;
        el.replaceChildren(toolbar, shortcutsBox, list, palette);
      }
      if (selId !== null && (focusNext || hadFocus)) field.focus();
      moving = false;
      if (selId !== null && focusNext) list.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
      focusNext = false;
    }

    const unsubscribe = subscribeSelection(() => {
      if (!ready) return;
      const sel = getSelection();
      const s = getState();
      if (sel !== null && s.kind === "open" && s.text?.id === sel.textId && sel.tierId !== tierId && s.text.tiers.some((t) => t.id === sel.tierId)) {
        commitField();
        tierId = sel.tierId;
        tierSelect.value = sel.tierId;
      }
      draw(true);
      // A selection from the timeline scrolls here too, without taking focus.
      list.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
    });

    return {
      element: el,
      render: () => draw(false),
      dispose: () => {
        unsubscribe();
        commitField();
      },
    };
  },
};
