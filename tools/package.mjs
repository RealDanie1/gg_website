/* Publish only browser assets and the generated snapshot. The database,
   source seed, scripts and Git metadata never enter the Pages artifact. */
import { cp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./store.mjs";

const output = path.join(ROOT, "dist");
async function snapshot(name) {
  return JSON.parse(await readFile(path.join(ROOT, "data/public", name + ".json"), "utf8"));
}

// Reject a mixed build before touching the previous preview.
const meta = await snapshot("meta");
if (!Number.isFinite(Date.parse(meta.updatedAt)) || !Number.isInteger(meta.matches) || meta.matches < 0) {
  throw new Error("Build the snapshot before packaging");
}
const roster = await snapshot("roster");
if (!Array.isArray(roster) || roster.length !== meta.members) throw new Error("Stored roster is incomplete");
const feed = await snapshot("feed");
if (feed.updatedAt !== meta.updatedAt || !Array.isArray(feed.matches) || feed.matches.length !== meta.matches) {
  throw new Error("Stored clan history is incomplete or out of date");
}
for (const { profileId } of roster) {
  if (!Number.isSafeInteger(profileId) || profileId < 1) throw new Error("Invalid roster ID");
  const player = await snapshot("players/" + profileId);
  if (player.updatedAt !== meta.updatedAt || player.detail?.profileId !== profileId) {
    throw new Error("Stored player data is missing or out of date for " + profileId);
  }
}
await rm(output, { recursive: true, force: true });
await mkdir(path.join(output, "data"), { recursive: true });
await cp(path.join(ROOT, "index.html"), path.join(output, "index.html"));
await cp(path.join(ROOT, "assets"), path.join(output, "assets"), { recursive: true });
await cp(path.join(ROOT, "data/public"), path.join(output, "data/public"), { recursive: true });
await writeFile(path.join(output, ".nojekyll"), "");
console.log("Packaged dist/ with snapshot from " + meta.updatedAt);
