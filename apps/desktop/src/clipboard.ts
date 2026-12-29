// The clipboard, for every panel: the system one, and the Notebook's list of
// what was copied last.
import { writeHtml as html, writeText as text } from "@tauri-apps/plugin-clipboard-manager";
import { copied } from "./notebook/recent";

export async function writeText(contents: string): Promise<void> {
  await text(contents);
  copied(contents);
}

export async function writeHtml(contents: string, plain: string): Promise<void> {
  await html(contents, plain);
  copied(plain);
}
