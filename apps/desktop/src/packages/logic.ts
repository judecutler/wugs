// Kits from a package index: what the Packages panel says and shows
// (src-tauri/src/packages.rs). Pure, npm-tested.

export type IndexView = { url: string; readAt: number | null; packages: number; leftOut: number; problem: string; public: boolean };
export type Standing = "new" | "installed" | "update" | "taken" | "later";
export type Requirement = [kind: string, id: string, version: string];
export type PackageRow = {
  index: string;
  kind: string;
  id: string;
  version: string;
  name: string;
  summary: string;
  license: string;
  authors: string[];
  source: string;
  bytes: number;
  files: number;
  requires: Requirement[];
  standing: Standing;
  installedVersion: string;
  edited: boolean;
};
export type PackagesView = { indexes: IndexView[]; packages: PackageRow[] };
export type InstalledPackage = { kit: { id: string; name: string }; updated: boolean; keptAs: string; missing: Requirement[]; view: PackagesView };

export type Show = "all" | "here" | "update";
export const SHOWS: readonly { id: Show; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "here", label: "Installed" },
  { id: "update", label: "Updates" },
];

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The packages that hold every typed word, in what a person would search by. */
export function shown(rows: readonly PackageRow[], query: string, show: Show): PackageRow[] {
  const words = fold(query).split(/\s+/u).filter((w) => w !== "");
  return rows.filter((r) => {
    if (show === "update" && r.standing !== "update") return false;
    if (show === "here" && r.standing !== "update" && r.standing !== "installed") return false;
    const text = fold([r.name, r.summary, r.id, r.kind, ...r.authors].join(" "));
    return words.every((w) => text.includes(w));
  });
}

export const updates = (rows: readonly PackageRow[]): number => rows.filter((r) => r.standing === "update").length;

export function size(bytes: number): string {
  if (bytes < 1024) return "under 1 KB";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** Version, size, licence and makers on one line. */
export const detailsLine = (r: PackageRow): string => [`Version ${r.version}`, size(r.bytes), r.license, `by ${r.authors.join(", ")}`].join(" · ");

/** What a card says about the copy on this computer; empty when there is nothing to say. */
export function standingNote(r: PackageRow): string {
  switch (r.standing) {
    case "new":
      return "";
    case "installed":
      return r.edited ? "Installed. You changed your copy." : "Installed.";
    case "update":
      return r.edited ? `You have version ${r.installedVersion}, with changes of your own. Updating keeps them as a separate kit.` : `You have version ${r.installedVersion}.`;
    case "taken":
      return "Another kit with this id is installed, so this one cannot be added.";
    case "later":
      return `This version of wugs cannot add a ${r.kind} from here yet.`;
  }
}

/** The button on a card; null when there is nothing to press. */
export const actionLabel = (r: PackageRow): string | null => (r.standing === "new" ? "Add" : r.standing === "update" ? `Update to ${r.version}` : null);

export const requiresLine = (list: readonly Requirement[]): string => (list.length === 0 ? "" : `Relies on ${list.map(([kind, id, v]) => `${id} ${v} (${kind})`).join(", ")}.`);

export function installedLines(done: InstalledPackage): string[] {
  const lines = [done.updated ? `Updated ${done.kit.name}.` : `Added ${done.kit.name}. Use it from the kit menu or the Kits panel.`];
  if (done.keptAs !== "") lines.push(`Your own changes are kept as «${done.keptAs}».`);
  if (done.missing.length > 0) lines.push(`It relies on ${done.missing.map(([, id]) => id).join(", ")}, not on this computer yet. Its other tools work.`);
  return lines;
}

const day = (seconds: number): string => {
  const d = new Date(seconds * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** An index in words: how many it lists, when it was read, and what went wrong. */
export function indexLine(i: IndexView): string {
  const parts = [i.readAt === null ? "Not read yet." : `${i.packages} ${i.packages === 1 ? "package" : "packages"}, read ${day(i.readAt)}.`];
  if (i.leftOut > 0) parts.push(`${i.leftOut} more ${i.leftOut === 1 ? "needs" : "need"} a newer wugs.`);
  if (i.problem !== "") parts.push(`${i.readAt === null ? "" : "This is the list from then. "}${i.problem}`);
  return parts.join(" ");
}
