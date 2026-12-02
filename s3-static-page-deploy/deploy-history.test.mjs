import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HISTORY_KEY, parseHistory, planPrune } from "./deploy-history.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-02T15:00:00.000Z");
const daysAgo = (days) => new Date(NOW - days * DAY_MS).toISOString();

describe("planPrune", () => {
  it("keeps every file already in the bucket on the first deploy that has no history", () => {
    const { history, remove } = planPrune({
      deploys: null,
      existing: ["index.html", "assets/old.js", "assets/shared.js", "assets/new.js"],
      current: ["index.html", "assets/shared.js", "assets/new.js"],
      now: NOW,
      keepDays: 7,
    });

    assert.deepEqual(remove, []);
    assert.deepEqual(history.deploys, [
      { deployedAt: daysAgo(0), files: ["assets/old.js"] },
      { deployedAt: daysAgo(0), files: ["assets/new.js", "assets/shared.js", "index.html"] },
    ]);
  });

  it("keeps the build this deploy replaces, however long ago it went live", () => {
    const { history, remove } = planPrune({
      deploys: [{ deployedAt: daysAgo(40), files: ["index.html", "assets/old.js"] }],
      existing: ["index.html", "assets/old.js", "assets/new.js", HISTORY_KEY],
      current: ["index.html", "assets/new.js"],
      now: NOW,
      keepDays: 7,
    });

    assert.deepEqual(remove, []);
    assert.equal(history.deploys.length, 2);
  });

  it("removes the files of a build replaced longer ago than the kept days, unless a kept build uses them", () => {
    const { history, remove } = planPrune({
      deploys: [
        { deployedAt: daysAgo(20), files: ["index.html", "assets/a.js", "assets/shared.js"] },
        { deployedAt: daysAgo(10), files: ["index.html", "assets/b.js", "assets/shared.js"] },
      ],
      existing: [
        "index.html",
        "assets/a.js",
        "assets/b.js",
        "assets/shared.js",
        "assets/c.js",
        HISTORY_KEY,
      ],
      current: ["index.html", "assets/c.js", "assets/shared.js"],
      now: NOW,
      keepDays: 7,
    });

    assert.deepEqual(remove, ["assets/a.js"]);
    assert.deepEqual(
      history.deploys.map((deploy) => deploy.deployedAt),
      [daysAgo(10), daysAgo(0)]
    );
  });

  it("keeps every build that was live at some point within the kept days", () => {
    const { history, remove } = planPrune({
      deploys: [
        { deployedAt: daysAgo(9), files: ["index.html", "assets/a.js"] },
        { deployedAt: daysAgo(5), files: ["index.html", "assets/b.js"] },
      ],
      existing: ["index.html", "assets/a.js", "assets/b.js", "assets/c.js", HISTORY_KEY],
      current: ["index.html", "assets/c.js"],
      now: NOW,
      keepDays: 7,
    });

    assert.deepEqual(remove, []);
    assert.equal(history.deploys.length, 3);
  });

  it("removes files that no kept build lists, such as one uploaded by hand, but never the history", () => {
    const { remove } = planPrune({
      deploys: [{ deployedAt: daysAgo(1), files: ["index.html", "assets/a.js"] }],
      existing: ["index.html", "assets/a.js", "assets/b.js", "manual.txt", HISTORY_KEY],
      current: ["index.html", "assets/b.js"],
      now: NOW,
      keepDays: 7,
    });

    assert.deepEqual(remove, ["manual.txt"]);
  });

  it("keeps a file that the new build brings back after its old build expired", () => {
    const { history, remove } = planPrune({
      deploys: [
        { deployedAt: daysAgo(30), files: ["index.html", "assets/x.js"] },
        { deployedAt: daysAgo(20), files: ["index.html", "assets/y.js"] },
      ],
      existing: ["index.html", "assets/x.js", "assets/y.js", HISTORY_KEY],
      current: ["index.html", "assets/x.js"],
      now: NOW,
      keepDays: 7,
    });

    assert.deepEqual(remove, []);
    assert.deepEqual(history.deploys.at(-1).files, ["assets/x.js", "index.html"]);
  });

  it("with zero kept days still keeps the build this deploy replaces and nothing older", () => {
    const { remove } = planPrune({
      deploys: [
        { deployedAt: daysAgo(2), files: ["index.html", "assets/a.js"] },
        { deployedAt: daysAgo(1), files: ["index.html", "assets/b.js"] },
      ],
      existing: ["index.html", "assets/a.js", "assets/b.js", "assets/c.js", HISTORY_KEY],
      current: ["index.html", "assets/c.js"],
      now: NOW,
      keepDays: 0,
    });

    assert.deepEqual(remove, ["assets/a.js"]);
  });
});

describe("parseHistory", () => {
  it("reads the deploys of a well formed history", () => {
    const deploys = [{ deployedAt: daysAgo(1), files: ["index.html"] }];

    assert.deepEqual(parseHistory(JSON.stringify({ deploys })), deploys);
  });

  it("returns null for text that is not JSON", () => {
    assert.equal(parseHistory("<Error>AccessDenied</Error>"), null);
  });

  it("returns null when a deploy lacks a readable date or a file list", () => {
    for (const broken of [
      {},
      { deploys: {} },
      { deploys: [{ files: ["index.html"] }] },
      { deploys: [{ deployedAt: "yesterday", files: ["index.html"] }] },
      { deploys: [{ deployedAt: daysAgo(1), files: "index.html" }] },
      { deploys: [{ deployedAt: daysAgo(1), files: [42] }] },
      { deploys: [null] },
    ]) {
      assert.equal(parseHistory(JSON.stringify(broken)), null, JSON.stringify(broken));
    }
  });
});
