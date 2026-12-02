export const HISTORY_KEY = ".deploy-history.json";

const DAY_MS = 24 * 60 * 60 * 1000;

const isDeploy = (value) =>
  value !== null &&
  typeof value === "object" &&
  typeof value.deployedAt === "string" &&
  !Number.isNaN(Date.parse(value.deployedAt)) &&
  Array.isArray(value.files) &&
  value.files.every((file) => typeof file === "string");

export const parseHistory = (text) => {
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed?.deploys) && parsed.deploys.every(isDeploy) ? parsed.deploys : null;
  } catch {
    return null;
  }
};

export const planPrune = ({ deploys, existing, current, now, keepDays }) => {
  const deployedAt = new Date(now).toISOString();
  const currentFiles = [...new Set(current)].sort();
  const inCurrent = new Set(currentFiles);
  const earlier = deploys ?? [
    {
      deployedAt,
      files: existing.filter((key) => key !== HISTORY_KEY && !inCurrent.has(key)).sort(),
    },
  ];
  const timeline = [...earlier, { deployedAt, files: currentFiles }];
  const cutoff = now - keepDays * DAY_MS;
  const kept = timeline.filter((deploy, index) => {
    const replacedBy = timeline[index + 1];
    return !replacedBy || Date.parse(replacedBy.deployedAt) >= cutoff;
  });
  const keep = new Set([HISTORY_KEY, ...kept.flatMap((deploy) => deploy.files)]);

  return {
    history: { deploys: kept },
    remove: existing.filter((key) => !keep.has(key)).sort(),
  };
};
