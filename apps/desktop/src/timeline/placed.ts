// Where annotations with no times of their own stand on the timeline, pure
// and unit-tested. ELAN's symbolic tiers hang off another tier: a free
// translation belongs to its sentence, the parts of a word divide it. Such
// an annotation is drawn over what it belongs to, sharing the span with its
// siblings on the same track, and is moved by moving that.
import type { SegmentRow, TierRow } from "../api";

/** `follows` is set when the span is not the segment's own: the segment it hangs from. */
export type Placed = SegmentRow & { follows?: string };

export function placed(segments: readonly SegmentRow[]): Placed[] {
  const byId = new Map(segments.map((s) => [s.id, s]));
  const timed = (s: SegmentRow) => s.startMs !== null && s.endMs !== null;
  const siblings = new Map<string, string[]>();
  const family = (s: SegmentRow) => `${s.parent ?? ""}|${s.tier}`;
  for (const s of segments) {
    if (timed(s) || !s.parent) continue;
    const list = siblings.get(family(s));
    if (list === undefined) siblings.set(family(s), [s.id]);
    else list.push(s.id);
  }
  const done = new Map<string, readonly [number, number] | null>();
  const spanOf = (s: SegmentRow, above: readonly string[]): readonly [number, number] | null => {
    if (s.startMs !== null && s.endMs !== null) return [s.startMs, s.endMs];
    const known = done.get(s.id);
    if (known !== undefined) return known;
    const parent = s.parent ? byId.get(s.parent) : undefined;
    // A ring of parents (two devices moving each other's) has no place.
    const from = parent === undefined || above.includes(parent.id) ? null : spanOf(parent, [...above, s.id]);
    let at: readonly [number, number] | null = null;
    if (from !== null) {
      const all = siblings.get(family(s)) ?? [s.id];
      const each = (from[1] - from[0]) / all.length;
      const i = all.indexOf(s.id);
      at = [from[0] + each * i, from[0] + each * (i + 1)];
    }
    done.set(s.id, at);
    return at;
  };
  return segments.map((s) => {
    if (timed(s) || !s.parent) return s;
    const at = spanOf(s, []);
    return at === null ? s : { ...s, startMs: at[0], endMs: at[1], follows: s.parent };
  });
}

export const hangs = (t: TierRow | undefined): boolean => t !== undefined && (t.kind ?? "").startsWith("symbolic");

/** The track with times of its own that this one hangs from, however far up; itself when it hangs from none. */
export function timedTrack(id: string, tiers: readonly TierRow[]): string {
  let at = id;
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers.find((x) => x.id === at);
    if (!hangs(t) || !t?.parent || !tiers.some((x) => x.id === t.parent)) return at;
    at = t.parent;
  }
  return at;
}

/** Why nothing is drawn freely on this track, or null when it can be. */
export function followsWhy(t: TierRow | undefined, tiers: readonly TierRow[]): string | null {
  if (t === undefined || !hangs(t)) return null;
  const over = tiers.find((x) => x.id === t.parent)?.name ?? "another track";
  return t.kind === "symbolic-association"
    ? `«${t.name}» follows «${over}» and has no times of its own. Double-click under a segment of «${over}» to write there.`
    : `«${t.name}» divides the segments of «${over}» and has no times of its own, so nothing can be drawn on it.`;
}

/** Why this segment's edges cannot move, or null. */
export function fixedWhy(s: Placed, all: readonly SegmentRow[], tiers: readonly TierRow[]): string | null {
  if (s.follows === undefined) return null;
  const over = all.find((x) => x.id === s.follows);
  const track = tiers.find((t) => t.id === over?.tier)?.name ?? "";
  return `This one takes its time from the segment it belongs to${track === "" ? "" : ` on «${track}»`}. Move that one's edges and this follows.`;
}

/** The segment an annotation made at `ms` on a one-to-one track belongs to; null when there is none there, or it has one. */
export function hostAt(t: TierRow | undefined, segments: readonly Placed[], ms: number): Placed | null {
  if (t === undefined || t.kind !== "symbolic-association" || !t.parent) return null;
  const host = segments.find((s) => s.tier === t.parent && s.startMs !== null && s.endMs !== null && ms >= s.startMs && ms < s.endMs);
  return host === undefined || segments.some((s) => s.tier === t.id && s.parent === host.id) ? null : host;
}
