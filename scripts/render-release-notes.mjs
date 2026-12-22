import { fileURLToPath, pathToFileURL } from "node:url";

const rawTag = process.argv[2];
if (!rawTag) {
  console.error("Usage: node --experimental-strip-types scripts/render-release-notes.mjs <tag>");
  process.exit(1);
}

const version = rawTag.startsWith("v") ? rawTag.slice(1) : rawTag;
const entriesPath = fileURLToPath(new URL("../src/lib/changelog/entries.ts", import.meta.url));
const { CHANGELOG } = await import(pathToFileURL(entriesPath).href);
const entry = CHANGELOG.find((item) => item.version === version);

if (!entry) {
  throw new Error(`No changelog entry for version ${version} (tag ${rawTag})`);
}

const sections = [
  ["new", "新增"],
  ["improved", "改进"],
  ["fixed", "修复"]
];
const sectionTitles = new Map(sections);

for (const item of entry.items) {
  if (!sectionTitles.has(item.kind)) {
    throw new Error(`Unknown changelog kind for version ${version}: ${item.kind}`);
  }
  if (typeof item.text?.zh !== "string" || !item.text.zh.trim()) {
    throw new Error(`Missing Chinese changelog text for version ${version}`);
  }
}

const rendered = sections
  .map(([kind, title]) => {
    const items = entry.items.filter((item) => item.kind === kind);
    if (items.length === 0) return "";
    return `## ${title}\n\n${items
      .map((item) => `- ${item.text.zh.trim().replace(/\r?\n+/g, " ")}`)
      .join("\n")}`;
  })
  .filter(Boolean);

if (rendered.length === 0) {
  throw new Error(`Changelog entry for version ${version} has no items`);
}

process.stdout.write(`${rendered.join("\n\n")}\n`);
