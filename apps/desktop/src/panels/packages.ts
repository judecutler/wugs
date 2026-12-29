// Packages (roadmap 37): the kits an index lists, added from their authors'
// own repositories after every file is checked against the index. The lists
// are kept, so they can be read offline; only Read again and Add use the
// network. Rules and words in ../packages/logic.ts.
import { errorText, packageInstall, packagesAddIndex, packagesRefresh, packagesRemoveIndex, packagesView } from "../api";
import { emptyState, h } from "../dom";
import { reloadKits } from "../kits/workspace";
import { actionLabel, detailsLine, indexLine, installedLines, requiresLine, shown, SHOWS, standingNote, updates, type PackageRow, type PackagesView, type Show } from "../packages/logic";
import { getKits, showToast } from "../store";
import type { PanelDef, PanelView } from "./panel";

export const packagesPanel: PanelDef = {
  title: "Packages",
  create(): PanelView {
    const el = h("div", { className: "panel panel-packages" });
    let data: PackagesView | null = null;
    let failed = "";
    let busy = false;
    let show: Show = "all";
    let armed: string | null = null;
    let kitsSeen: unknown = null;

    const find = h("input", { type: "search", placeholder: "Find a kit", spellcheck: false });
    find.setAttribute("aria-label", "Find a package");
    find.oninput = () => drawList();
    const again = h("button", { type: "button", textContent: "Read again", title: "Read every index again (needs the internet)" });
    again.onclick = () => void act(async () => (data = await packagesRefresh()));
    const chips = h("div", { className: "scopes", role: "radiogroup", ariaLabel: "Which packages" });
    const list = h("ul", { className: "pk-list" });
    const address = h("input", { type: "url", placeholder: "https://example.org/wugs-index/", spellcheck: false, maxLength: 500 });
    address.setAttribute("aria-label", "Address of an index");
    const add = h("button", { type: "submit", textContent: "Add index" });
    const sources = h("ul", { className: "pk-sources" });

    async function act(f: () => Promise<unknown>) {
      if (busy) return;
      busy = true;
      draw();
      try {
        await f();
        failed = "";
      } catch (e) {
        showToast({ tone: "error", lines: errorText(e).split("\n") });
      } finally {
        busy = false;
        draw();
      }
    }

    const form = h("form", { className: "pk-add" }, address, add);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (address.value.trim() === "") return;
      void act(async () => {
        data = await packagesAddIndex({ address: address.value });
        address.value = "";
      });
    };

    async function install(r: PackageRow) {
      await act(async () => {
        const done = await packageInstall({ index: r.index, kind: r.kind, id: r.id, version: r.version });
        data = done.view;
        await reloadKits();
        kitsSeen = getKits();
        showToast({ tone: "info", lines: installedLines(done) });
      });
    }

    function card(r: PackageRow) {
      const label = actionLabel(r);
      const note = standingNote(r);
      const needs = requiresLine(r.requires);
      const many = (data?.indexes.length ?? 0) > 1;
      return h(
        "li",
        { className: "pk-card" },
        h(
          "div",
          { className: "pk-head" },
          h("strong", { textContent: r.name }),
          r.standing === "installed" ? h("span", { className: "kit-badge", textContent: "installed" }) : null,
          label === null ? null : h("button", { type: "button", className: r.standing === "update" ? "primary" : "", textContent: label, ariaLabel: `${label}: ${r.name}`, disabled: busy, onclick: () => void install(r) }),
        ),
        h("p", { textContent: r.summary }),
        h("p", { className: "kit-note", textContent: detailsLine(r) }),
        h("p", { className: "kit-note pk-from", textContent: `From ${r.source.replace(/^https:\/\//u, "")}${many ? `, listed by ${new URL(r.index).host}` : ""}` }),
        needs === "" ? null : h("p", { className: "kit-note", textContent: needs }),
        note === "" || r.standing === "installed" && !r.edited ? null : h("p", { className: "kit-note", textContent: note }),
      );
    }

    function drawList() {
      if (data === null) return;
      const rows = shown(data.packages, find.value, show);
      list.replaceChildren(...rows.map(card));
      if (rows.length === 0 && data.packages.length > 0) list.replaceChildren(h("li", { className: "kit-note", textContent: show === "update" ? "Everything here is up to date." : "No package matches." }));
    }

    function draw() {
      add.disabled = busy;
      again.disabled = busy || (data?.indexes.length ?? 0) === 0;
      again.textContent = busy ? "Working…" : "Read again";
      if (data === null) {
        el.replaceChildren(emptyState("Packages", failed === "" ? "Loading…" : failed));
        return;
      }
      const v = data;
      const n = updates(v.packages);
      chips.replaceChildren(
        ...SHOWS.map((s) => {
          const b = h("button", { type: "button", textContent: s.id === "update" && n > 0 ? `${s.label} (${n})` : s.label });
          b.setAttribute("role", "radio");
          b.setAttribute("aria-checked", String(s.id === show));
          b.onclick = () => {
            show = s.id;
            draw();
          };
          return b;
        }),
      );
      drawList();
      sources.replaceChildren(
        ...v.indexes.map((i) =>
          h(
            "li",
            {},
            h("code", { textContent: i.url }),
            h("p", { className: i.problem === "" ? "kit-note" : "kit-note kit-warn", textContent: indexLine(i) }),
            i.public
              ? null
              : h("button", {
                  type: "button",
                  className: "danger",
                  disabled: busy,
                  textContent: armed === i.url ? "Remove? Click again" : "Remove",
                  title: "Stop reading this index. Kits you added from it stay.",
                  onclick: () => {
                    if (armed !== i.url) {
                      armed = i.url;
                      draw();
                      return;
                    }
                    armed = null;
                    void act(async () => (data = await packagesRemoveIndex({ url: i.url })));
                  },
                }),
          ),
        ),
      );
      // The fields are the same elements each time, so what is typed stays.
      const held = document.activeElement;
      el.replaceChildren(
        h("p", { className: "kit-intro", textContent: "Kits other people made. They come from their authors' own GitHub pages, and wugs checks every file against the index before it adds one." }),
        ...(v.packages.length === 0
          ? [h("p", { className: "kit-note pk-none", textContent: v.indexes.length === 0 ? "wugs has no public index yet. If your department, archive or project has one, add its address below. To add a kit from a file, use the Kits panel." : "The indexes below list nothing this version of wugs can use." })]
          : [h("div", { className: "pk-bar" }, find, again), chips, list]),
        h("h4", { textContent: "Indexes" }),
        h("p", { className: "kit-note", textContent: "An index lists packages and the exact files each one holds. Add only an index run by people you trust." }),
        sources,
        form,
      );
      if (held instanceof HTMLElement && el.contains(held)) held.focus();
    }

    async function load() {
      try {
        data = await packagesView();
      } catch (e) {
        failed = errorText(e);
      }
      draw();
    }

    draw();
    return {
      element: el,
      // A kit deleted or made in the Kits panel changes what a card says.
      render: () => {
        const kits = getKits();
        if (kits === kitsSeen || busy) return;
        kitsSeen = kits;
        void load();
      },
    };
  },
};
