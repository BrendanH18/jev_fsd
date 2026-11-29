// How far a run has got, from the drives finished so far: shared by the /bench page's status line and
// the Node runners' --progress lines. Wall time only; nothing here enters a result.

const clock = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
};

// "4 of 12 done · 1 min 12 s elapsed · about 2 min 24 s left"
export function progressText(done, total, elapsedMs) {
  const parts = [`${done} of ${total} done`, `${clock(elapsedMs)} elapsed`];
  if (done > 0 && done < total) parts.push(`about ${clock((elapsedMs / done) * (total - done))} left`);
  return parts.join(" · ");
}
