// The Texts panel's list: finding a text in a long list, and what deleting
// and bringing back texts says. Pure, npm-tested.

export type Row = { id: string; title: string; segments: number };
export type Deleted = Row;

/** Texts at which the list gets a find box. */
export const FIND_FROM = 8;

/** Texts drawn at once: a corpus of thousands is found by typing, not by scrolling. */
export const DRAWN = 200;

/** The rows to draw, and how many are left out. The text on screen is always among them. */
export function drawn<T extends { id: string }>(rows: readonly T[], shown: string | null, most: number): { rows: T[]; more: number } {
  if (rows.length <= most) return { rows: [...rows], more: 0 };
  const first = rows.slice(0, most);
  const current = shown === null || first.some((t) => t.id === shown) ? undefined : rows.find((t) => t.id === shown);
  return { rows: current === undefined ? first : [current, ...first], more: rows.length - first.length - (current === undefined ? 0 : 1) };
}

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const nameOf = (t: { title: string }): string => (t.title === "" ? "(untitled)" : t.title);

/** The texts whose title holds every typed word, accents and capitals aside. */
export function found<T extends { title: string }>(texts: readonly T[], typed: string): T[] {
  const words = fold(typed).split(/\s+/u).filter((w) => w !== "");
  return texts.filter((t) => {
    const title = fold(nameOf(t));
    return words.every((w) => title.includes(w));
  });
}

const texts = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "text" : "texts"}`;

export const deleteLabel = (n: number): string => (n === 0 ? "Delete the chosen texts" : `Delete ${texts(n)}`);

export function deletedLines(gone: readonly { title: string }[]): string[] {
  return [`Deleted ${gone.length === 1 ? `«${nameOf(gone[0]!)}»` : texts(gone.length)}.`, "Bring it back any time under Deleted texts."].map((l, i) => (i === 1 && gone.length > 1 ? "Bring them back any time under Deleted texts." : l));
}

export const deletedToggle = (n: number): string => `Deleted texts (${n.toLocaleString("en")})`;

/** Which text to show once some are gone: the one on screen if it stays, else the one after it, else the one before. */
export function nextShown(all: readonly { id: string }[], gone: ReadonlySet<string>, shown: string | null): string | null {
  if (shown === null || !gone.has(shown)) return shown;
  const at = all.findIndex((t) => t.id === shown);
  const after = all.slice(at + 1).find((t) => !gone.has(t.id));
  const before = all.slice(0, Math.max(0, at)).reverse().find((t) => !gone.has(t.id));
  return after?.id ?? before?.id ?? null;
}
