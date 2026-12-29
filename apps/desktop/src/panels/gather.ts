// Gather from the web (roadmap 75): name a few sites, let wugs read them
// slowly in the background, then look the pages over and add the good ones
// as texts. Words and choices in ../gather/logic.ts.
import { errorText, webClear, webImport, webReview, webStart, webStop, webView } from "../api";
import { localDay } from "../dates";
import { emptyState, h } from "../dom";
import { addLabel, chosenFirst, DELAYS, judgedNote, leftLine, listed, PAGE_LIMITS, pageLine, pageNote, progressLine, shows, sitesFrom, timeNote, type Job, type Page, type Review, type Show } from "../gather/logic";
import { getState, refreshAll, selectText, showToast } from "../store";
import type { PanelDef, PanelView } from "./panel";

const POLL_MS = 2000;
const DRAWN = 200;
const openProject = (): string | null => {
  const s = getState();
  return s.kind === "open" ? s.info.path : null;
};

export const gatherPanel: PanelDef = {
  title: "Gather from the web",
  create(): PanelView {
    const el = h("div", { className: "panel panel-gather" });
    let project: string | null = null;
    let job: Job | null = null;
    let review: Review | null = null;
    let chosen = new Set<string>();
    let show: Show = "all";
    let busy = false;
    let armed = false;
    let timer: number | undefined;
    // An answer for a project no longer open is dropped.
    let epoch = 0;

    const sites = h("textarea", { rows: 3, spellcheck: false, placeholder: "news.example.org\nhttps://blog.example.org/archive" });
    sites.setAttribute("aria-label", "Sites to gather from, one per line");
    const pick = (label: string, values: readonly number[], words: (n: number) => string, first: number) => {
      const s = h("select", {}, ...values.map((n) => h("option", { value: String(n), textContent: words(n) })));
      s.setAttribute("aria-label", label);
      s.value = String(first);
      return s;
    };
    const pages = pick("How many pages at most", PAGE_LIMITS, (n) => `Up to ${n.toLocaleString("en")} new pages`, 200);
    const delay = pick("How long to wait between pages of one site", DELAYS, (n) => `A page every ${n} seconds`, 3);
    const time = h("p", { className: "note" });
    const drawTime = () => {
      const n = new Set([...sitesFrom(sites.value), ...(job?.seeds ?? [])]).size;
      time.textContent = timeNote(n, Number(pages.value), Number(delay.value));
    };
    sites.oninput = pages.onchange = delay.onchange = drawTime;

    async function act(f: () => Promise<void>) {
      if (busy) return;
      busy = true;
      draw();
      const mine = epoch;
      try {
        await f();
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      } finally {
        busy = false;
        if (mine === epoch) draw();
      }
    }

    function watch() {
      window.clearTimeout(timer);
      if (job?.running !== true) return;
      const mine = epoch;
      timer = window.setTimeout(() => {
        void webView()
          .then((v) => {
            if (mine !== epoch) return;
            job = v;
            if (!v.running) return look();
            drawStatus();
            watch();
          })
          .catch(() => watch());
      }, POLL_MS);
    }

    /** Read what was gathered, and tick what looks right. */
    const look = () =>
      act(async () => {
        const mine = epoch;
        const r = await webReview();
        if (mine !== epoch) return;
        review = r;
        chosen = new Set(chosenFirst(r));
        show = r.judged ? "good" : "all";
      });

    const start = () =>
      act(async () => {
        job = await webStart({ seeds: sitesFrom(sites.value), maxPages: Number(pages.value), delaySeconds: Number(delay.value), today: localDay(new Date()) });
        sites.value = "";
        watch();
      });

    const status = h("p", { className: "gt-status", role: "status" });
    const left = h("p", { className: "note" });
    const drawStatus = () => {
      if (job === null || !job.exists) return;
      status.textContent = progressLine(job);
      left.textContent = leftLine(job.left);
    };

    const add = h("button", { type: "button", className: "primary gt-add" });
    const drawAdd = () => {
      if (review === null) return;
      add.textContent = busy ? "Working…" : addLabel(review, chosen);
      add.disabled = busy || chosen.size === 0;
    };
    add.onclick = () =>
      void act(async () => {
        const mine = epoch;
        const done = await webImport({ urls: [...chosen] });
        showToast({ tone: "info", lines: done.lines });
        if (mine !== epoch) return;
        const r = await webReview();
        if (mine !== epoch) return;
        review = r;
        chosen = new Set();
        await refreshAll();
        if (done.text !== null) await selectText(done.text);
      });

    function row(p: Page) {
      const box = h("input", { type: "checkbox", checked: chosen.has(p.url), disabled: busy || p.here || p.words === 0 });
      box.onchange = () => {
        if (box.checked) chosen.add(p.url);
        else chosen.delete(p.url);
        drawAdd();
      };
      const note = pageNote(p);
      return h("li", {}, h("label", {}, box, h("strong", { textContent: p.title })), h("p", { className: "gt-line", textContent: pageLine(p), title: p.url }), h("p", { className: "gt-sample", textContent: p.sample }), note === "" ? null : h("p", { className: "gt-note", textContent: note }));
    }

    function reviewBlock(r: Review) {
      const rows = listed(r, show);
      const able = rows.filter((p) => !p.here && p.words > 0);
      const chips = h("div", { className: "scopes", role: "radiogroup", ariaLabel: "Which pages to list" });
      chips.append(
        ...shows(r).map((s) => {
          const b = h("button", { type: "button", textContent: s.label });
          b.setAttribute("role", "radio");
          b.setAttribute("aria-checked", String(s.id === show));
          b.onclick = () => {
            show = s.id;
            draw();
          };
          return b;
        }),
      );
      const every = (on: boolean) => () => {
        for (const p of able) {
          if (on && p.like === "") chosen.add(p.url);
          else if (!on) chosen.delete(p.url);
        }
        draw();
      };
      return h(
        "section",
        { className: "gt-review" },
        h("p", { className: "note", textContent: judgedNote(r) }),
        chips,
        h("div", { className: "gt-actions" }, add, h("button", { type: "button", textContent: "Choose these", disabled: busy || able.length === 0, onclick: every(true) }), h("button", { type: "button", textContent: "Choose none of these", disabled: busy || able.length === 0, onclick: every(false) })),
        rows.length === 0 ? h("p", { className: "note", textContent: "No page here." }) : h("ul", { className: "gt-pages" }, ...rows.slice(0, DRAWN).map(row)),
        rows.length > DRAWN ? h("p", { className: "note", textContent: `The first ${DRAWN} of ${rows.length} are listed. Choose these and Add take all ${rows.length}.` }) : null,
      );
    }

    function draw() {
      if (openProject() === null) {
        el.replaceChildren(emptyState("Gather from the web", "Open a project first. The pages you add become texts in it."));
        return;
      }
      if (job === null) {
        el.replaceChildren(emptyState("Gather from the web", "Loading…"));
        return;
      }
      const j = job;
      drawTime();
      drawStatus();
      drawAdd();
      const typed = document.activeElement === sites;
      const go = h("button", { type: "button", className: "primary gt-start", textContent: j.exists ? "Start again" : "Start", disabled: busy, onclick: () => void start() });
      const clear = h("button", {
        type: "button",
        className: "danger",
        textContent: armed ? "Forget these pages? Click again" : "Start over",
        title: "Forget the sites and the pages gathered. Texts you added stay.",
        disabled: busy,
        onclick: () => {
          if (!armed) {
            armed = true;
            draw();
            return;
          }
          armed = false;
          void act(async () => {
            job = await webClear();
            review = null;
          });
        },
      });
      el.replaceChildren(
        h("p", { className: "note", textContent: "Name sites that publish in the language you study: a newspaper, a ministry, a blog. wugs reads their pages one by one, keeps the text and shows it to you before anything enters the project. It obeys each site's rules for programs and never leaves the sites you name." }),
        ...(j.exists ? [h("p", { className: "gt-seeds" }, "From ", ...j.seeds.flatMap((s, i) => [i === 0 ? "" : ", ", h("code", { textContent: s.replace(/^https?:\/\//u, "").replace(/\/$/u, "") })])), status, left] : []),
        ...(j.running
          ? [h("div", { className: "gt-actions" }, h("button", { type: "button", className: "gt-stop", textContent: "Stop", onclick: () => void webStop() }), j.kept > 0 ? h("button", { type: "button", textContent: "Look at what it has", disabled: busy, onclick: () => void look() }) : null)]
          : [h("label", { className: "gt-sites" }, j.exists ? "Add more sites, or leave this empty to look for new pages" : "Sites, one per line", sites), h("div", { className: "gt-actions" }, pages, delay, go, j.exists ? clear : null), time]),
        ...(review === null || review.pages.length === 0 ? [] : [reviewBlock(review)]),
      );
      if (typed && sites.isConnected) sites.focus();
    }

    async function load() {
      const mine = ++epoch;
      window.clearTimeout(timer);
      job = null;
      review = null;
      draw();
      if (project === null) return;
      try {
        const v = await webView();
        if (mine !== epoch) return;
        job = v;
        if (v.exists) delay.value = String(DELAYS.find((n) => n >= v.delaySeconds) ?? 3);
        draw();
        watch();
        if (v.kept > 0 && !v.running) await look();
      } catch (e) {
        if (mine === epoch) el.replaceChildren(emptyState("Gather from the web", errorText(e)));
      }
    }

    draw();
    return {
      element: el,
      render: () => {
        const now = openProject();
        if (now === project) return;
        project = now;
        void load();
      },
      dispose: () => {
        epoch++;
        window.clearTimeout(timer);
      },
    };
  },
};
