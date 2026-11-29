// Conservative simulator following targets, not statutory distances. All distances are
// bumper to bumper; road grip comes from the same module state as vehicle physics.
import { CAR, G, ROAD, comfort } from "./vehicle.js";

export const FOLLOWING_STANDSTILL_M = 3;
export const FOLLOWING_REACTION_S = 0.4;
const GAP_RECOVERY_MPS = 2;

// `scale`: how many times the usual gap to leave (twice, tailgated: sim/tailgaters.js).
export function followingPolicy(vehicle, lead, { scale = 1 } = {}) {
  if (!vehicle || !Number.isFinite(vehicle.v))
    throw new RangeError("Following policy requires a vehicle with a finite speed");
  if (!lead || !Number.isFinite(lead.gap_m) || !Number.isFinite(lead.speed))
    throw new RangeError("Following policy requires a lead with a finite gap and speed");
  if (!Number.isFinite(scale) || scale <= 0) throw new RangeError("Following gap scale must be finite and positive");
  const spec = vehicle.spec || CAR,
    leadSpec = lead.vehicle?.spec || CAR;
  const v = Math.max(0, vehicle.v),
    ahead = Math.max(0, lead.speed);
  const gap = Math.max(0, lead.gap_m),
    grip = Math.max(0.05, ROAD.mu);
  const braking = Math.min(spec.maxBrake, comfort().decel);
  // Reserve a decision interval, actuator lag and the whole jerk-limited ramp
  // from the present positive acceleration to comfortable braking. Give the
  // leader no corresponding delay: it may already be braking when observed.
  const reaction =
    FOLLOWING_REACTION_S +
    (spec.accelLag ?? CAR.accelLag) +
    (Math.max(0, vehicle.a || 0) + braking) / (spec.jerkMax || CAR.jerkMax);
  const headway = 2 * Math.sqrt(0.9 / Math.min(0.9, grip));
  // Stationary obstacles such as open doors have geometry-only specifications.
  const leadBraking = Math.min(leadSpec.maxBrake ?? CAR.maxBrake, grip * G);
  const leadStop = (ahead * ahead) / (2 * leadBraking);
  const stopping = v * reaction + (v * v) / (2 * braking) - leadStop;
  const target = FOLLOWING_STANDSTILL_M + scale * Math.max(v * headway, stopping);
  const room = Math.max(0, gap - FOLLOWING_STANDSTILL_M);
  // Invert v*reaction + v²/(2*braking) <= room + leader stopping distance.
  const br = braking * reaction;
  const stopSpeed = Math.sqrt(br * br + 2 * braking * (room + leadStop)) - br;
  // Rebuild a lost time gap progressively instead of demanding gap/headway as
  // an immediate speed after a cut-in. Close or open at at most 2 m/s relative
  // to the leader; the stopping ceiling can demand firmer braking when needed.
  let approachSpeed = ahead + Math.max(-GAP_RECOVERY_MPS, Math.min(GAP_RECOVERY_MPS, (gap - target) / 3));
  if (gap < target) approachSpeed = Math.min(approachSpeed, v);
  // With a tailgater behind, build the extra gap by easing off from the car's
  // speed. The stopping ceiling still takes priority when the leader is close.
  if (scale > 1) approachSpeed = Math.max(approachSpeed, v - GAP_RECOVERY_MPS);
  const safeSpeed = room > 0 ? Math.max(0, Math.min(stopSpeed, approachSpeed)) : 0;
  return {
    gap_scale: scale,
    target_gap_m: target,
    safe_speed_mps: safeSpeed,
    headway_s: headway,
    reaction_s: reaction,
    braking_mps2: braking,
  };
}

const SAME_LANE_SIDE_M = 1.4;

// How far `o` is behind `observer` in its lane, going its way: from its front bumper to the observer's
// rear bumper (m), or null.
export function behindInLane(observer, o, look) {
  if (!(look >= 0)) throw new RangeError("Behind-in-lane lookback must be a nonnegative distance");
  const heading = o.psi - observer.psi;
  const alignment = Math.cos(Math.atan2(Math.sin(heading), Math.cos(heading)));
  if (alignment < 0.87) return null;
  const spec = observer.spec || CAR,
    os = o.spec || CAR,
    local = observer.toLocal(o.x, o.y);
  if (Math.abs(local.right) > SAME_LANE_SIDE_M) return null;
  const gap = -spec.rearOverhang - (local.ahead + (os.length - os.rearOverhang) * alignment);
  return gap < -0.5 || gap > look ? null : gap;
}
