// Each pair is one case after averaging matched repeats. Resample whole groups,
// keeping both arms together and weighting each case equally in the estimate.
const draws = 4000;

function randomIndex(seed) {
  let state = seed;
  return size => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 4294967296 * size);
  };
}

function empty() {
  return { count: 0, left: 0, right: 0, leftScore: 0, rightScore: 0, originalScore: 0 };
}

function add(sum, item) {
  sum.count += item.count;
  sum.left += item.left;
  sum.right += item.right;
  sum.leftScore += item.leftScore;
  sum.rightScore += item.rightScore;
  sum.originalScore += item.originalScore;
  return sum;
}

function difference(sum, metric) {
  const ratio = metric === "costPerSuccess";
  const before = sum.left / (ratio ? sum.leftScore : sum.count);
  const after = sum.right / (ratio ? sum.rightScore : sum.count);
  // Score differences use a fixed precision so 0.99 - 1 meets a 0.01 margin.
  const gain = metric === "score" ? scoreDelta(after - before) : before - after;
  const quality = scoreDelta((sum.rightScore - sum.originalScore) / sum.count);
  return { before, after, gain, quality };
}

const scoreDelta = value => Math.round(value * 1e12) / 1e12;

function bounds(values) {
  values.sort((a, b) => a - b);
  const lower = values[draws * 0.025];
  const upper = values[draws * 0.975 - 1];
  return { lower, upper, halfWidth: (upper - lower) / 2 };
}

export function paired(cases, metric, seed) {
  const grouped = new Map();
  for (const { group, left, right, original } of cases) {
    const field = metric === "costPerSuccess" ? "cost" : metric;
    const sum = grouped.get(group) ?? empty();
    add(sum, {
      count: 1, left: left[field], right: right[field],
      leftScore: left.score, rightScore: right.score, originalScore: original.score,
    });
    grouped.set(group, sum);
  }
  const groups = [...grouped.values()];
  const sample = { cases: cases.length, groups: groups.length, draws, seed };
  if (groups.length < 2) return { ...sample, inconclusive: "insufficient-groups" };
  const point = difference(groups.reduce(add, empty()), metric);
  const next = randomIndex(seed);
  const gains = [], qualities = [];
  for (let i = 0; i < draws; i++) {
    const sum = empty();
    for (let j = 0; j < groups.length; j++) add(sum, groups[next(groups.length)]);
    const estimate = difference(sum, metric);
    if (!Number.isFinite(estimate.gain)) return { ...sample, inconclusive: "undefined-gain" };
    gains.push(estimate.gain);
    qualities.push(estimate.quality);
  }
  if (!Number.isFinite(point.gain)) return { ...sample, inconclusive: "undefined-gain" };
  return { ...sample, ...point, interval: bounds(gains), qualityInterval: bounds(qualities) };
}

export function baselineProblem(result, minGain) {
  if (result.inconclusive) return result.inconclusive;
  if (result.interval.halfWidth >= minGain || Math.abs(result.gain) >= minGain) return "baseline-noise";
  return null;
}
