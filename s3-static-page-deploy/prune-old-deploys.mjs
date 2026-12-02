import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { HISTORY_KEY, parseHistory, planPrune } from "./deploy-history.mjs";

const DELETE_BATCH_SIZE = 1000;
const MAX_AWS_OUTPUT_BYTES = 256 * 1024 * 1024;

const aws = (args) =>
  execFileSync("aws", args, {
    encoding: "utf8",
    maxBuffer: MAX_AWS_OUTPUT_BYTES,
    stdio: ["ignore", "pipe", "pipe"],
  });

const listBuild = (root, prefix = "") =>
  readdirSync(path.join(root, prefix), { withFileTypes: true }).flatMap((entry) => {
    const key = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listBuild(root, key) : [key];
  });

const listBucket = (bucket) =>
  JSON.parse(
    aws(["s3api", "list-objects-v2", "--bucket", bucket, "--query", "Contents[].Key", "--output", "json"])
  ) ?? [];

const readHistoryText = (bucket, workDir) => {
  const target = path.join(workDir, "history.json");
  try {
    aws(["s3api", "get-object", "--bucket", bucket, "--key", HISTORY_KEY, target]);
  } catch (error) {
    if (String(error.stderr).includes("NoSuchKey")) return null;
    throw error;
  }
  return readFileSync(target, "utf8");
};

const writeHistory = (bucket, workDir, history) => {
  const file = path.join(workDir, "next-history.json");
  writeFileSync(file, JSON.stringify(history));
  aws([
    "s3api",
    "put-object",
    "--bucket",
    bucket,
    "--key",
    HISTORY_KEY,
    "--body",
    file,
    "--content-type",
    "application/json",
    "--cache-control",
    "no-store",
  ]);
};

const removeKeys = (bucket, workDir, keys) => {
  for (let start = 0; start < keys.length; start += DELETE_BATCH_SIZE) {
    const batch = keys.slice(start, start + DELETE_BATCH_SIZE);
    const file = path.join(workDir, `delete-${start}.json`);
    writeFileSync(file, JSON.stringify({ Objects: batch.map((Key) => ({ Key })), Quiet: true }));
    const output = aws([
      "s3api",
      "delete-objects",
      "--bucket",
      bucket,
      "--delete",
      `file://${file}`,
      "--output",
      "json",
    ]).trim();
    const errors = output ? (JSON.parse(output).Errors ?? []) : [];
    if (errors.length > 0) {
      const detail = errors.map((error) => `${error.Key} (${error.Code})`).join(", ");
      throw new Error(`S3 did not delete ${errors.length} files: ${detail}`);
    }
  }
};

const { BUCKET: bucket, BUILD_DIR: buildDir, KEEP_DAYS: keepDaysInput = "" } = process.env;
const keepDays = Number(keepDaysInput);
if (!bucket || !buildDir || keepDaysInput.trim() === "" || !Number.isFinite(keepDays) || keepDays < 0) {
  throw new Error("BUCKET, BUILD_DIR and KEEP_DAYS (zero or more days) are required");
}

const dryRun = process.argv.includes("--dry-run");
const workDir = mkdtempSync(path.join(tmpdir(), "deploy-history-"));
const historyText = readHistoryText(bucket, workDir);
const deploys = historyText === null ? null : parseHistory(historyText);
if (historyText !== null && deploys === null) {
  console.log(`::warning::${HISTORY_KEY} is unreadable, so this deploy keeps every file already in the bucket`);
}

const { history, remove } = planPrune({
  deploys,
  existing: listBucket(bucket),
  current: listBuild(buildDir),
  now: Date.now(),
  keepDays,
});

console.log(`Builds kept: ${history.deploys.length}. Files to remove: ${remove.length}.`);
remove.forEach((key) => console.log(`  ${key}`));

if (!dryRun) {
  writeHistory(bucket, workDir, history);
  removeKeys(bucket, workDir, remove);
}
