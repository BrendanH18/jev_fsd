// Published model-answer counts and proportions, shared by the gallery and offline comparisons.
const ANSWER_FIELDS = ["candidate", "motion", "headlights", "route"];
const DISPOSITIONS = ["responses", "timeouts", "cancelled", "errors"];

const difference = (left, right) => (left === null || right === null ? null : right - left);
const percent = (count, total) => (count !== null && total > 0 ? (100 * count) / total : null);
const sum = (values) => values.reduce((total, value) => total + value, 0);

function row(value, leftCount, leftTotal, rightCount, rightTotal) {
  const left = { count: leftCount, share_pct: percent(leftCount, leftTotal) };
  const right = { count: rightCount, share_pct: percent(rightCount, rightTotal) };
  return {
    value,
    left,
    right,
    delta_count: difference(left.count, right.count),
    delta_percentage_points: difference(left.share_pct, right.share_pct),
  };
}

function measures(drive, profile) {
  if (profile === "requests") {
    return {
      count: drive.calls,
      counts: Object.fromEntries(DISPOSITIONS.map((field) => [field, drive[field]])),
      context: { driving_decisions: drive.decisions, fallbacks: drive.fallbacks },
    };
  }
  const counts = drive.choices[profile];
  const count = sum(Object.values(counts));
  return {
    count,
    counts,
    context: { recorded_replies: drive.responses, replies_with_answer_pct: percent(count, drive.responses) },
  };
}

const choiceIds = (left, right) => [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
const occurrences = (counts, key) => (Object.hasOwn(counts, key) ? counts[key] : 0);

function distribution(leftDrive, rightDrive, profile) {
  const left = measures(leftDrive, profile);
  const right = measures(rightDrive, profile);
  const requests = profile === "requests";
  const values = requests ? DISPOSITIONS : choiceIds(left.counts, right.counts);
  const count = (side, value) => (requests || side.count > 0 ? occurrences(side.counts, value) : null);
  return {
    denominator: requests ? "recorded calls" : "recorded replies with a recognized answer to this question",
    left: { denominator_count: left.count, ...left.context },
    right: { denominator_count: right.count, ...right.context },
    rows: values.map((value) => row(value, count(left, value), left.count, count(right, value), right.count)),
  };
}

function answerCoverage(left, right) {
  return {
    denominator: "recorded replies",
    left: { denominator_count: left.responses },
    right: { denominator_count: right.responses },
    rows: ANSWER_FIELDS.map((field) => ({
      ...row(
        field,
        sum(Object.values(left.choices[field])),
        left.responses,
        sum(Object.values(right.choices[field])),
        right.responses,
      ),
      recognized_choices: { left: left.choices[field], right: right.choices[field] },
    })),
  };
}

function mixStats(counts, total) {
  const values = Object.values(counts);
  const peak = Math.max(0, ...values);
  return {
    denominator_count: total,
    choices_observed: values.length,
    most_frequent_choices: Object.keys(counts)
      .filter((id) => counts[id] === peak)
      .sort(),
    top_share_pct: percent(peak, total),
    effective_choices: total ? 1 / sum(values.map((count) => (count / total) ** 2)) : null,
  };
}

function candidateDiversity(left, right) {
  const before = left.choices.candidate;
  const after = right.choices.candidate;
  const leftTotal = sum(Object.values(before));
  const rightTotal = sum(Object.values(after));
  const ids = choiceIds(before, after);
  return {
    denominator: "recorded replies with a recognized candidate answer",
    left: mixStats(before, leftTotal),
    right: mixStats(after, rightTotal),
    shared_choices: ids.filter((id) => Object.hasOwn(before, id) && Object.hasOwn(after, id)),
    mix_distance_pct:
      leftTotal && rightTotal
        ? 50 * sum(ids.map((id) => Math.abs(occurrences(before, id) / leftTotal - occurrences(after, id) / rightTotal)))
        : null,
  };
}

export function decisionProfile(left, right, profile) {
  if (profile === "answer-coverage") return answerCoverage(left, right);
  if (profile === "candidate-diversity") return candidateDiversity(left, right);
  return distribution(left, right, profile);
}
