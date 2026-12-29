"""The real app, end to end: the tutorial, every panel in every kit, and the
features a mocked backend cannot vouch for. See README.md.

    python3 tools/real-app/test.py [--out DIR] [--only TEXT]
"""

import argparse
import csv
import gzip
import io
import json
import random
import re
import shutil
import sys
import tarfile
import tempfile
import traceback
from pathlib import Path

from drive import DESKTOP, WINDOWS, App

STEPS = []


def step(f):
    STEPS.append(f)
    return f


def check(ok, what):
    if not ok:
        raise AssertionError(what)


def words(rng, syllables, n):
    return " ".join("".join(rng.choice(syllables) for _ in range(rng.randint(2, 3))) for _ in range(n))


def make_files(at: Path):
    """Invented text in two invented languages: a corpus, a Leipzig archive and a text file."""
    rng = random.Random(4)
    ours, theirs = "ke si tu na lo mi ra pe wi ko".split(), "stra vik zhu dno gor chek blyn oy".split()
    doc = lambda s, n: "\n".join(" ".join(words(rng, s, rng.randint(6, 14)).capitalize() + "." for _ in range(4)) for _ in range(n))
    with gzip.open(at / "kanu.jsonl.gz", "wt", encoding="utf-8") as f:
        for i in range(120):
            f.write(json.dumps({"text": doc(theirs if i % 4 == 0 else ours, 3), "url": f"https://s{i % 7}.example/{i}", "timestamp": "2023-05-02T00:00:00Z"}) + "\n")
    (at / "ours.txt").write_text("\n\n".join(doc(ours, 4) for _ in range(12)), encoding="utf-8")
    with tarfile.open(at / "kan_news_2021_10K.tar.gz", "w:gz") as t:
        for name, body in [("sentences", "".join(f"{i}\t{words(rng, ours, 8).capitalize()}.\n" for i in range(1, 701))), ("sources", "1\thttps://a.example/x\t2021-03-01\n"), ("inv_so", "".join(f"1\t{i}\n" for i in range(1, 701)))]:
            data = body.encode()
            head = tarfile.TarInfo(f"kan_news_2021_10K/kan_news_2021_10K-{name}.txt")
            head.size = len(data)
            t.addfile(head, io.BytesIO(data))


@step
def the_tutorial_opens(app, files):
    title = app.run("await press(document, 'Tutorial'); await until(() => store.getState().text, 'the tutorial'); (await until(() => button(document, 'Skip the tour'), 'the tour')).click(); return store.getState().text.title;")
    check(title == "Counting to six (tutorial)", title)


@step
def a_table_is_kept_in_the_notebook(app, files):
    book = app.run(
        """const f = await show('frequencies'); await until(() => f.querySelector('tbody tr'), 'the list'); await press(f, 'Copy table'); const n = await show('notebook'); await press(n, 'Keep');
        await until(() => n.querySelector('.nb-entries > li'), 'the entry'); type(n.querySelector('.nb-note'), 'Five numbers.'); type(n.querySelector('.nb-title'), 'A first look');
        let b; await until(() => ((async () => { b = await api.notebookView(); })(), b?.title === 'A first look' && b.entries[0]?.note === 'Five numbers.'), 'the words saved'); return b;"""
    )
    e = book["entries"][0]
    check(e["holds"] == "table" and "wʌn\t1" in e["kept"] and e["from"] == "Frequencies", e)


@step
def a_recording_is_split_into_two_texts_and_back(app, files):
    made, after = app.run(
        """const t = await show('timeline'); await until(() => /[1-9]/.test(t.querySelector('.tl-clock-total').textContent), 'the recording');
        // The sound loads a moment after the waveform, and loading it puts the playhead back at the start.
        await wait(1500); const c = t.querySelector('canvas').getBoundingClientRect(); const at = { clientX: c.left + c.width / 2, clientY: c.top + 60, bubbles: true, button: 0 };
        t.querySelector('canvas').dispatchEvent(new MouseEvent('mousedown', at)); window.dispatchEvent(new MouseEvent('mouseup', at)); await until(() => /0:0[2-5]/.test(t.querySelector('.tl-clock-now').textContent), 'the playhead to move');
        await press(t, 'More'); await press(t, 'Split into texts'); await press(await until(() => t.querySelector('.tl-split-text:not([hidden])'), 'the form'), 'Split');
        await until(() => store.getState().texts.length === 2, 'a second text'); const made = store.getState().texts.map((x) => x.segments);
        await press(t.querySelector('.tl-toolbar'), 'Undo'); await until(() => store.getState().texts.length === 1, 'the undo'); return [made, store.getState().texts.map((x) => x.segments)];"""
    )
    check(sum(made) == after[0] and min(made) > 0, (made, after))
    check(not app.run("return [...document.querySelectorAll('.toast')].some((t) => t.innerText.includes('Open it'))"), "the toast still offers the text that was undone")


@step
def a_text_is_renamed_deleted_and_brought_back(app, files):
    title = app.run(
        """const p = await show('texts'); await press(p, 'Rename'); const i = await until(() => p.querySelector('.texts-rename input'), 'the field'); type(i, 'Counting, renamed'); p.querySelector('.texts-rename').requestSubmit();
        await until(() => store.getState().texts[0].title === 'Counting, renamed', 'the new title'); await press(p, 'Delete…'); (await until(() => { const b = p.querySelector('.texts-delete'); return b && !b.disabled ? b : null; }, 'the delete button')).click();
        await until(() => store.getState().texts.length === 0, 'the text gone'); (await until(() => button(document.querySelector('.toast') ?? document.body, 'Undo'), 'Undo in the message')).click(); await until(() => store.getState().text, 'the text back'); return store.getState().text.title;"""
    )
    check(title == "Counting, renamed", title)


@step
def an_elan_file_shows_its_dependent_tracks_and_takes_a_new_annotation(app, files):
    eaf = DESKTOP.parents[1] / "crates" / "wugs-elan" / "tests" / "fixtures" / "sample.eaf"
    at = app.run(
        """const r = await api.importFile({ path: args[0] }); await store.refreshAll(); await store.selectText(r.text); const t = await show('timeline'); await wait(500);
        const { placed } = await import('/src/timeline/placed.ts'); const s = store.getState().text; const over = placed(s.segments).filter((x) => x.follows);
        // One translation removed, so there is an empty place to write in.
        const tier = s.tiers.find((x) => x.kind === 'symbolic-association'); const gone = s.segments.find((x) => x.tier === tier.id); await api.deleteSegment({ textId: s.id, segmentId: gone.id }); await store.refreshText(); await press(t, 'Fit');
        // The names stand beside their tracks, scrolled or not, whatever text was here before.
        const bar = t.querySelector('.tl-lane-bar'); const off = () => Math.round(t.querySelector('.tl-gutter-tier').getBoundingClientRect().top - t.querySelector('canvas').getBoundingClientRect().top - 132 + bar.scrollTop);
        if (off() !== 0) throw new Error(`the names are ${off()} px from their tracks`);
        if (!bar.hidden) { bar.scrollTop = 9999; await wait(200); if (bar.scrollTop === 0 || off() !== 0) throw new Error(`the tracks do not scroll: ${bar.scrollTop}, ${off()}`); bar.scrollTop = 48 * s.tiers.indexOf(tier); await wait(200); }
        const spot = () => { const r = [...t.querySelectorAll('.tl-gutter-tier')][s.tiers.indexOf(tier)].getBoundingClientRect(); return `${r.top} ${r.height}`; };
        const spots = []; for (let was = '', still = 0; still < 10; still = spot() === was ? still + 1 : 0) { was = spot(); spots.push(was); await wait(100); if (spots.length > 150) throw new Error('the track never comes to rest: ' + spots.slice(-6).join(' | ')); }
        const seen = () => { const c = t.querySelector('canvas').getBoundingClientRect(); const b = t.querySelector('.tl-lane-bar'); return { spot: spot(), canvas: [c.left, c.top, c.width, c.height], bar: [b.scrollTop, b.scrollHeight, b.clientHeight, b.hidden], rows: [...t.querySelectorAll('.tl-gutter-tier')].map((r) => [r.textContent, r.getBoundingClientRect().top]) }; };
        window.__double = [];
        for (const kind of ['mousedown', 'dblclick']) addEventListener(kind, (e) => window.__double.push([kind, e.clientX, e.clientY, e.offsetX, e.offsetY, e.target.className || e.target.tagName, seen()]), { capture: true });
        new MutationObserver(() => { const i = t.querySelector('input.tl-edit:not([hidden])'); if (i) window.__double.push(['editor', i.value, i.style.top, i.style.left]); }).observe(t, { subtree: true, attributes: true, childList: true, attributeFilter: ['hidden', 'style'] });
        // On a small screen the panel itself scrolls to its last tracks.
        t.scrollTop = t.scrollHeight; await wait(200);
        const host = store.getState().text.segments.find((x) => x.id === gone.parent); const row = [...t.querySelectorAll('.tl-gutter-tier')][s.tiers.indexOf(tier)].getBoundingClientRect(); const c = t.querySelector('canvas').getBoundingClientRect();
        const [m, sec] = t.querySelector('.tl-clock-total').textContent.split(':').map(Number); const length = (m * 60 + sec) * 1000;
        if (row.bottom > t.getBoundingClientRect().bottom + 1 || row.top < t.getBoundingClientRect().top) throw new Error('the track is out of sight: ' + JSON.stringify([row.top, row.bottom, t.getBoundingClientRect().top, t.getBoundingClientRect().bottom, t.scrollTop, t.scrollHeight, innerWidth, innerHeight, seen()]));
        return { dependent: over.length, tier: tier.id, host: host.id, x: c.left + (c.width * (host.startMs + host.endMs)) / 2 / length, y: row.top + row.height / 2, row: spot(), screen: [innerWidth, innerHeight, devicePixelRatio] };""",
        str(eaf),
    )
    check(at["dependent"] > 0, "no annotation took its time from another")
    app.double_click(at["x"], at["y"])
    new = app.run(
        """const e = await until(() => document.querySelector('input.tl-edit:not([hidden])'), 'the text box'); type(e, 'written here'); e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return until(() => store.getState().text.segments.find((x) => x.content === 'written here'), 'the new annotation');"""
    )
    check(new["parent"] == at["host"] and new["tier"] == at["tier"] and new["startMs"] is None, [new, at, app.run("return window.__double;")])


@step
def a_text_fixed_in_elan_comes_back_once(app, files):
    path, before = app.run("const T = store.getState().texts.find((t) => t.title.startsWith('Counting')); const e = await api.exportText({ textId: T.id, format: 'elan', folder: args[0] }); return [e.path, (await api.getText({ textId: T.id })).segments.length];", str(files))
    eaf = Path(path)
    text = eaf.read_text(encoding="utf-8")
    check('TIME_VALUE="2720"' in text and "wugs:" not in text, text[:2000])
    eaf.write_text(text.replace('TIME_VALUE="2720"', 'TIME_VALUE="2700"'), encoding="utf-8")
    lines, segments = app.run("const r = await api.importFile({ path: args[0] }); await store.refreshAll(); return [r.lines, (await api.getText({ textId: r.text })).segments];", path)
    check(len(segments) == before, f"{before} segments became {len(segments)}: {lines}")
    # The sentence and its translation share that boundary.
    check(sum(s["endMs"] == 2700 for s in segments) == 2 and any("brought up to date" in x for x in lines), lines)


@step
def a_text_glossed_in_flex_comes_back_glossed(app, files):
    text, before = app.run("const T = store.getState().texts.find((t) => t.title.startsWith('Counting')); const e = await api.exportText({ textId: T.id, format: 'flextext', folder: args[0] }); return [e.path, (await api.getText({ textId: T.id })).segments.length];", str(files))
    flex = Path(text)
    xml = flex.read_text(encoding="utf-8")
    check('vernacular="true"' in xml and 'type="gls"' in xml and 'lang="und"' not in xml, xml[:3000])
    lines, segments = app.run("const r = await api.importFile({ path: args[0] }); await store.refreshAll(); return [r.lines, (await api.getText({ textId: r.text })).segments.length];", text)
    check(segments == before and not any("not the same" in x or "got what" in x for x in lines), lines)
    # The sentence left empty in the tutorial, written, glossed and translated elsewhere.
    empty = "<phrase" + xml.rsplit("<phrase", 1)[1]
    head, tail = empty.split(">", 1)
    done = head + '><words><word><item type="txt" lang="en">sɪks</item></word></words>' + tail[tail.index("</phrase>"):]
    flex.write_text(xml.replace(empty, done), encoding="utf-8")
    lines = app.run("const r = await api.importFile({ path: args[0] }); await store.refreshAll(); return r.lines;", text)
    check(any("got what the file adds" in x for x in lines), lines)

    lift = app.run("const e = await api.exportLexicon({ format: 'lift', folder: args[0] }); return e.path;", str(files))
    lexicon = Path(lift)
    xml = lexicon.read_text(encoding="utf-8")
    end = xml.index("</sense>") + len("</sense>")
    lexicon.write_text(xml[:end] + '<sense id="new_33333333-0000-4000-8000-000000000001"><gloss lang="en"><text>from FLEx</text></gloss></sense>' + xml[end:], encoding="utf-8")
    count = "(await api.lexiconList({ query: '' })).reduce((n, e) => [n[0] + 1, n[1] + e.glosses.length], [0, 0])"
    was = app.run(f"return {count};")
    lines, now = app.run(f"const r = await api.importFile({{ path: args[0] }}); await store.refreshAll(); return [r.lines, {count}];", lift)
    check(now == [was[0], was[1] + 1], f"{was} became {now}: {lines}")


@step
def a_spreadsheet_filled_in_comes_back(app, files):
    path, before = app.run("const T = store.getState().texts.find((t) => t.title.startsWith('Counting')); const e = await api.exportText({ textId: T.id, format: 'table', folder: args[0] }); return [e.path, (await api.getText({ textId: T.id })).segments.length];", str(files))
    sheet = Path(path)
    with sheet.open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    check(rows[0][-1] == "wugs id" and len(rows) > 2, rows)
    rows[1][1] = "corrected in a spreadsheet"
    with sheet.open("w", encoding="utf-8", newline="") as f:
        csv.writer(f).writerows(rows)
    lines, says = app.run("const r = await api.importFile({ path: args[0] }); await store.refreshAll(); return [r.lines, (await api.getText({ textId: r.text })).segments.map((s) => s.content)];", path)
    check(len(says) == before and "corrected in a spreadsheet" in says, [lines, says])


@step
def ready_made_corpora_come_in(app, files):
    app.run("await api.importFile({ path: args[0] }); await store.refreshAll();", str(files / "ours.txt"))
    seen, lines, ticks = app.run(
        """const seen = await api.corpusPreview({ path: args[0] }); let ticks = 0; const un = await api.onCorpusProgress(() => ticks++);
        const r = await api.corpusImport({ asked: { path: args[0], take: 100, random: true, licence: '', oursOnly: true, date: '2026-12-30' } }); un(); await store.reloadTexts(); return [seen, r.lines, ticks];""",
        str(files / "kanu.jsonl.gz"),
    )
    check(seen["items"] == 120 and seen["reads"]["like"] == 90 and ticks > 0, (seen, ticks))
    check("restricted" in lines[1] and "do not read like your texts" in lines[2], lines)
    lines = app.run("const r = await api.corpusImport({ asked: { path: args[0], take: 700, random: false, licence: 'CC BY', oursOnly: false, date: '2026-12-30' } }); await store.reloadTexts(); return r.lines;", str(files / "kan_news_2021_10K.tar.gz"))
    check(lines == ["2 new texts, 700 sentences. Each keeps where it came from in its details."], lines)


@step
def tables_for_python_and_r_are_written(app, files):
    r = app.run("return api.exportTables({ folder: args[0], date: '2026-12-30', includeRestricted: false });", str(files))
    at = Path(r["path"])
    check(sorted(p.name for p in at.iterdir()) == ["README.md", "morphs.csv", "senses.csv", "sentences.csv", "start.R", "start.ipynb", "texts.csv", "words.csv"], list(at.iterdir()))
    check(r["restrictedLeftOut"] > 0 and r["words"] > 5000, r)


@step
def a_recordings_card_shows_its_length(app, files):
    says = app.run("const m = await show('media'); return until(() => [...m.querySelectorAll('.bin-time')].map((x) => x.textContent).find((x) => x !== ''), 'the length');")
    check(re.fullmatch(r"\d+:\d\d", says), says)


@step
def every_panel_opens_in_every_kit(app, files):
    ids = app.run("return Object.keys((await import('/src/panels/registry.ts')).PANELS);")
    seen, blank, broken = set(), [], []
    for kit in ["org.wugs.scrolls", "org.wugs.glyphs", "org.wugs.tongues"]:
        app.run("const w = await import('/src/kits/workspace.ts'); await w.useKit(args[0], false); await wait(500);", kit)
        for i in ids:
            shown = app.run(
                """const { SHOW_PANEL } = await import('/src/panels/panel.ts'); window.dispatchEvent(new CustomEvent(SHOW_PANEL, { detail: args[0] })); await wait(150);
                const e = document.querySelector('.panel-' + args[0]); if (!e || !e.offsetParent) return null; for (let n = 0; n < 60 && e.innerText.trim().length < 3; n++) await wait(150);
                // A field the page and the backend name differently shows up as one of these.
                return [e.innerText.trim().length, [...e.innerText.matchAll(/.*(NaN|\\bundefined\\b|\\[object ).*/g)].map((m) => m[0])];""",
                i,
            )
            if shown is not None:
                shown, odd = shown
                broken += [(i, x) for x in odd]
                seen.add(i)
                if shown < 3:
                    blank.append((kit, i))
    check(not blank, f"nothing in {blank}")
    check(not broken, broken)
    check(seen == set(ids), f"never shown: {sorted(set(ids) - seen)}")


@step
def two_devices_pair_work_apart_and_agree(app, files):
    if WINDOWS:
        return  # Both copies would share the one user's folders there.
    eaf = DESKTOP.parents[1] / "crates" / "wugs-elan" / "tests" / "fixtures" / "sample.eaf"
    app.run("await store.enterProject(await api.createProject({ path: args[0], researcher: 'prs_Ana' })); const r = await api.importFile({ path: args[1] }); await store.refreshAll(); await store.selectText(r.text);", str(files / "field"), str(eaf))
    apart = files / "second-computer"
    apart.mkdir()
    desk = App(apart, app.shots, second=True)
    try:
        # The code and the port as the Devices panel shows them.
        digits, port = app.run("const d = await show('devices'); await press(d, 'Show pairing code'); const c = await until(() => d.querySelector('.pair-code'), 'the code'); return [c.textContent.replace(' ', ''), d.innerText.match(/port (\\d+)/)[1]];")
        joined = desk.run("const j = await api.pairJoin({ path: args[0], researcher: 'prs_Ben', addr: '127.0.0.1:' + args[1], code: args[2], label: 'Desk' }); await store.enterProject(j.project); return j.standing;", str(files / "desk"), port, digits)
        check(joined == "member", joined)
        port = app.run("const d = await show('devices'); await press(d, 'Make this device reachable'); await until(() => /Reachable for sync on port/.test(d.innerText), 'the port'); return d.innerText.match(/sync on port (\\d+)/)[1];")
        sync = "const d = await show('devices'); type(await until(() => d.querySelector('form.inline input'), 'the address'), '127.0.0.1:' + args[0]); window.__toasts = []; const n = 0; await press(d, 'Sync now'); await until(() => window.__toasts.slice(n).find((t) => /Synced with|sync/i.test(t)), 'the report'); await until(() => { const b = [...document.querySelectorAll('.panel-devices button')].find((x) => x.textContent === 'Sync now'); return b && !b.disabled; }, 'the end of the sync'); return window.__toasts.slice(n);"
        report = desk.run(sync, port)
        check(any("Synced with" in t for t in report), report)
        first = "const T = store.getState().texts[0]; if (store.getState().text?.id !== T.id) await store.selectText(T.id); const g = (x) => x.content.startsWith('köpekler'); const s = store.getState().text.segments.find(g); const at = { textId: T.id, segmentId: s.id };"
        same = "return JSON.stringify((await api.getText({ textId: store.getState().texts[0].id })).segments.map((s) => [s.id, s.content, s.startMs, s.endMs]));"
        check(desk.run(first + same) == app.run(first + same), "the text did not arrive whole")

        # Apart: both add to one sentence, and each glosses its first word another way.
        gloss = first + "let v = await api.glossGet(at); if (v.words.length === 0) { await api.glossTokenize({ ...at, forms: ['köpekler', 'geldi'] }); v = await api.glossGet(at); } return v.words[0].id;"
        token = app.run(gloss)
        desk.run(sync, port)
        write = first + "await api.glossApply({ ...at, tokenId: args[0], morphs: [{ surface: 'köpekler', type: 'root', gloss: args[1] }] }); const now = store.getState().text.segments.find((x) => x.id === s.id).content; await api.editSegmentContent({ ...at, content: args[2] === 'end' ? now + ' burada' : 'işte ' + now, base: now });"
        app.run(write.replace("g = (x) => x.content.startsWith('köpekler')", "g = (x) => x.content.includes('köpekler')"), token, "dogs", "end")
        desk.run(write.replace("g = (x) => x.content.startsWith('köpekler')", "g = (x) => x.content.includes('köpekler')"), token, "hounds", "start")
        for _ in range(2):
            desk.run(sync, port)
        both = [x.run(same) for x in (app, desk)]
        check(both[0] == both[1], both)
        check("işte köpekler geldi burada" in both[0], f"both people's words stay in the sentence: {both[0][:300]}")

        # A sync that lands while Ben is typing in Transcribe: he saves what he typed, and Ana's words stay.
        for x in (app, desk):
            x.run("await store.refreshAll();")
        desk.run(first.replace("startsWith('köpekler')", "includes('köpekler')") + "store.selectSegment({ textId: T.id, segmentId: s.id }); const p = await show('transcribe'); const f = await until(() => p.querySelector('.tx-field'), 'the field'); await until(() => f.value === s.content, 'its text'); f.focus(); type(f, 'evet ' + f.value);")
        app.run(first.replace("startsWith('köpekler')", "includes('köpekler')") + "await api.editSegmentContent({ ...at, content: s.content + ' hemen', base: s.content });")
        desk.run("await api.syncNow({ addr: '127.0.0.1:' + args[0] }); await store.refreshAll(); const f = document.querySelector('.panel-transcribe .tx-field'); if (!f.value.startsWith('evet')) throw new Error('the draft went: ' + f.value); f.focus(); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await wait(500);", port)
        desk.run(sync, port)
        both = [x.run(same) for x in (app, desk)]
        check(both[0] == both[1] and "evet işte köpekler geldi burada hemen" in both[0], both)

        counts = [x.run("return await api.conflictCount();") for x in (app, desk)]
        check(counts[0] == counts[1] and counts[0] > 0, f"the two glosses are a question for people: {counts}")

        # One of them settles it in the Conflicts panel, and the other sees it settled.
        app.run("await store.refreshAll(); const c = await show('conflicts'); for (let i = 0; i < 10 && (await api.conflictCount()) > 0; i++) { await press(c, 'Keep this'); await wait(400); }")
        desk.run(sync, port)
        counts = [x.run("return await api.conflictCount();") for x in (app, desk)]
        check(counts == [0, 0], counts)

        # The same with a gloss, which holds one value: what arrived under Ben's typing is his to choose, not gone.
        has = first.replace("startsWith('köpekler')", "includes('köpekler')")
        desk.run("await store.refreshAll();" + has + "store.selectSegment({ textId: T.id, tierId: s.tier, segmentId: s.id }); const p = await show('gloss'); const f = await until(() => p.querySelector('.gl-cell input'), 'the gloss cell'); f.focus(); type(f, 'canine');")
        app.run(has + "const v = await api.glossGet(at); await api.glossSet({ ...at, morphId: v.words.flatMap((w) => w.morphs)[0].id, gloss: 'wolf', lang: null });")
        desk.run("await api.syncNow({ addr: '127.0.0.1:' + args[0] }); await store.refreshAll(); await wait(500); const f = document.querySelector('.panel-gloss .gl-cell input'); if (f.value !== 'canine') throw new Error('the draft went: ' + f.value); f.focus(); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await wait(500);", port)
        desk.run(sync, port)
        said = [x.run(has + "return [await api.conflictCount(), (await api.glossGet(at)).words.flatMap((w) => w.morphs)[0].gloss];") for x in (app, desk)]
        check(said == [[1, "canine"]] * 2, said)
        # And with a text's details, a person's name and a recording's: each saved over what its field showed.
        app.run("const T = store.getState().texts[0].id; await api.setTextMetadata({ textId: T, key: 'Genre', value: 'tale' }); await api.peopleCommand('person_add', { name: 'Ayse', role: 'speaker' });")
        desk.run(sync, port)
        app.run("const T = store.getState().texts[0].id; await api.setTextMetadata({ textId: T, key: 'Genre', value: 'folktale', base: 'tale' }); const p = (await api.peopleCommand('people_view')).people[0]; await api.peopleCommand('person_set_name', { person: p.id, name: 'Ayşe Kaya', base: 'Ayse' });")
        desk.run("await api.syncNow({ addr: '127.0.0.1:' + args[0] }); const T = store.getState().texts[0].id; await api.setTextMetadata({ textId: T, key: 'Genre', value: 'myth', base: 'tale' }); const p = (await api.peopleCommand('people_view')).people[0]; await api.peopleCommand('person_set_name', { person: p.id, name: 'Ayşe K.', base: 'Ayse' });", port)
        desk.run(sync, port)
        said = [x.run("return await api.conflictCount();") for x in (app, desk)]
        check(said == [3, 3], said)

        # A lost device is turned away.
        app.run("const d = await show('devices'); await press(d, 'Mark lost…'); await press(d, 'Mark lost'); await until(() => [...d.querySelectorAll('.badge')].some((b) => b.textContent === 'lost'), 'the mark');")
        app.run(first + "await api.setTextMetadata({ textId: T.id, key: 'place', value: 'Ankara' });")
        try:
            report = desk.run(sync, port)
        except RuntimeError as e:
            report = [str(e)]
        # The toast of the last good sync may still have been on screen.
        check("Synced with" not in report[-1] and "closed the connection" in report[-1], report)
        check("Ankara" not in desk.run("return JSON.stringify(await api.textMetadata({ textId: store.getState().texts[0].id }));"), "a lost device still received work")
        errors = desk.said()[1]
        check(not errors, errors)
    finally:
        desk.close()


@step
def a_copied_project_folder_is_noticed_and_works_as_a_device_of_its_own(app, files):
    first, copy = files / "original", files / "copy"
    app.run("await store.enterProject(await api.createProject({ path: args[0], researcher: 'prs_Ana' })); await api.createText({ title: 'Before the copy' });", str(first))
    app.run("await store.enterProject(await api.createProject({ path: args[0], researcher: 'prs_Ana' }));", str(files / "elsewhere"))
    shutil.copytree(first, copy)
    said = app.run("await store.enterProject(await api.openProject({ path: args[0], researcher: 'prs_Ana' })); return (await until(() => document.querySelector('.relocation-slot')?.innerText.trim(), 'the banner'));", str(copy))
    check("is a copy of" in said and "original" in said, said)
    app.run("await press(document.querySelector('.relocation-slot'), 'Create fresh device identity'); await until(() => document.querySelector('.relocation-slot').innerText.trim() === '', 'the banner to go'); await api.createText({ title: 'In the copy' });")
    # Each folder writes its own journal, so neither can fork the other's.
    app.run("await store.enterProject(await api.openProject({ path: args[0], researcher: 'prs_Ana' })); await api.createText({ title: 'In the original' });", str(first))
    names = lambda root: {f.name for f in (root / "log").rglob("*.jsonl")}
    check(len(names(first)) == 1 and names(first) < names(copy), [names(first), names(copy)])
    check(app.run("return document.querySelector('.relocation-slot').innerText.trim();") == "", "the original was taken for a copy")
    shown = app.run("await store.enterProject(await api.openProject({ path: args[0], researcher: 'prs_Ana' })); return [store.getState().texts.map((t) => t.title).sort(), document.querySelector('.relocation-slot').innerText.trim()];", str(copy))
    check(shown == [["Before the copy", "In the copy"], ""], shown)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", default=str(Path(tempfile.gettempdir()) / "wugs-real-app"), help="screenshots and the app's log")
    ap.add_argument("--only", default="", help="steps whose name holds this (the tutorial always opens)")
    ap.add_argument("--size", default="", help="the window's size, such as 1028x665: what CI's Windows screen leaves")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")
    failed = []
    with tempfile.TemporaryDirectory(prefix="wugs-real-app-", ignore_cleanup_errors=True) as scratch:
        files = Path(scratch) / "files"
        files.mkdir()
        make_files(files)
        app = App(Path(scratch), Path(a.out))
        try:
            if a.size:
                w, h = map(int, a.size.split("x"))
                app.call("POST", f"/session/{app.session}/window/rect", {"width": w, "height": h})
            print(app.run("return `${navigator.userAgent}, ${innerWidth} by ${innerHeight}`;"))
            for f in STEPS:
                if a.only not in f.__name__ and f is not STEPS[0]:
                    continue
                try:
                    f(app, files)
                    toasts, errors = app.said()
                    check(not errors, f"page errors: {errors}")
                    print("ok  ", f.__name__.replace("_", " "), flush=True)
                except Exception as e:
                    failed.append(f.__name__)
                    print("FAIL", f.__name__.replace("_", " "), "\n    ", e if isinstance(e, (RuntimeError, AssertionError)) else traceback.format_exc(), flush=True)
                    try:
                        print("     toasts and errors:", app.said())
                    except Exception:
                        pass
                app.shot(f"{STEPS.index(f):02}-{f.__name__}")
        finally:
            app.close()
    if failed:
        sys.exit(f"{len(failed)} failed")


if __name__ == "__main__":
    main()
