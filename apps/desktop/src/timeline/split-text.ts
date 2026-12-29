// Splitting a recording into texts, and what a text's own part of its
// recording (`span`) means for the timeline. Pure, npm-tested.

/** A text's part of its recording, in ms; `end` null runs to the recording's end. */
export type Span = { start: number; end: number | null };

/** The part of `spans` inside a text's own part; a span across its edge is cut there. */
export function inside(spans: readonly (readonly [number, number])[], own: Span | null): [number, number][] {
  const from = own?.start ?? 0;
  const to = own?.end ?? Infinity;
  return spans.map(([a, b]): [number, number] => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a);
}

/** Why the recording cannot be split at the playhead now, or null. */
export function splitBlocker(hasRecording: boolean, atMs: number, own: Span | null, durationMs: number): string | null {
  if (!hasRecording) return "Load the text's recording first.";
  if (atMs <= (own?.start ?? 0) || atMs >= (own?.end ?? durationMs)) return "Put the playhead where the next text begins, inside this text's part of the recording.";
  return null;
}

/** A title for the new text: the old one with the next part number. */
export function nextTitle(title: string, taken: readonly string[]): string {
  const m = /^(.*?)\s*\(part (\d+)\)$/u.exec(title);
  const base = m?.[1] ?? (title === "" ? "Text" : title);
  let n = m === null ? 2 : Number(m[2]) + 1;
  while (taken.includes(`${base} (part ${n})`)) n++;
  return `${base} (part ${n})`;
}

const mmss = (ms: number): string => {
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};

export function splitNote(atMs: number, sentences: number): string {
  const what = sentences === 0 ? "No segment starts after it yet, so the new text starts empty." : `${sentences === 1 ? "The segment that starts" : `The ${sentences} segments that start`} after it ${sentences === 1 ? "goes" : "go"} to the new text, with translations, glosses and notes.`;
  return `From ${mmss(atMs)} on, the recording belongs to a new text. ${what}`;
}

export const splitDone = (title: string, sentences: number): string => (sentences === 0 ? `Made «${title}» from the rest of the recording.` : `Made «${title}» with ${sentences} ${sentences === 1 ? "segment" : "segments"}.`);
