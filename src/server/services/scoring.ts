import { ApiError } from "@/server/http/errors";

export type ScoringCriterion = { id: string; maxScoreHundredths: number };
export type ScoringInput = { criterionId: string; score: number };

export function validateScores(
  criteria: ScoringCriterion[],
  scores: ScoringInput[],
) {
  const maximums = new Map(
    criteria.map((criterion) => [criterion.id, criterion.maxScoreHundredths]),
  );
  const received = new Set<string>();
  if (!criteria.length || scores.length !== criteria.length)
    throw new ApiError(
      422,
      "VALIDATION_ERROR",
      "Submit every criterion exactly once.",
    );
  return scores.map(({ criterionId, score }) => {
    const max = maximums.get(criterionId);
    const hundredths = Math.round(score * 100);
    if (
      max === undefined ||
      received.has(criterionId) ||
      !Number.isFinite(score) ||
      score < 0 ||
      hundredths > max ||
      hundredths / 100 !== score
    ) {
      throw new ApiError(
        422,
        "VALIDATION_ERROR",
        "A criterion is duplicated, invalid, or outside its score range.",
      );
    }
    received.add(criterionId);
    return {
      criterionId,
      scoreHundredths: hundredths,
      maxScoreHundredths: max,
    };
  });
}

type Fraction = { numerator: bigint; denominator: bigint };

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function add(a: Fraction, b: Fraction): Fraction {
  const numerator = a.numerator * b.denominator + b.numerator * a.denominator;
  const denominator = a.denominator * b.denominator;
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function compare(a: Fraction, b: Fraction): number {
  const difference = a.numerator * b.denominator - b.numerator * a.denominator;
  return difference > 0n ? 1 : difference < 0n ? -1 : 0;
}

type RankedTeam = { id: string; name: string; logoUrl: string | null };
type RoundMaximum = { id: string; maxScoreHundredths: number };
type RoundTotal = { teamId: string; roundId: string; scoreHundredths: number };

// Provisional D08/D09: equal configured rounds; unsubmitted rounds contribute zero;
// exact comparison before display rounding; descending shared competition rank.
export function rankTeams(
  teams: RankedTeam[],
  rounds: RoundMaximum[],
  totals: RoundTotal[],
) {
  const byTeam = new Map<string, Map<string, number>>();
  for (const total of totals) {
    const scores = byTeam.get(total.teamId) ?? new Map<string, number>();
    if (scores.has(total.roundId))
      throw new Error(
        "Multiple evaluations encountered under the single-judge policy.",
      );
    scores.set(total.roundId, total.scoreHundredths);
    byTeam.set(total.teamId, scores);
  }
  const ranked = teams
    .map((team) => {
      let fraction: Fraction = { numerator: 0n, denominator: 1n };
      for (const round of rounds) {
        if (round.maxScoreHundredths <= 0)
          throw new Error("A configured round has no positive maximum.");
        const score = byTeam.get(team.id)?.get(round.id) ?? 0;
        if (score < 0 || score > round.maxScoreHundredths)
          throw new Error("Stored evaluation exceeds criterion maxima.");
        fraction = add(fraction, {
          numerator: BigInt(score),
          denominator: BigInt(round.maxScoreHundredths),
        });
      }
      if (rounds.length) fraction.denominator *= BigInt(rounds.length);
      return { team, fraction };
    })
    .sort(
      (a, b) =>
        compare(b.fraction, a.fraction) ||
        (a.team.id < b.team.id ? -1 : a.team.id > b.team.id ? 1 : 0),
    );

  let rank = 0;
  return ranked.map(({ team, fraction }, index) => {
    if (index === 0 || compare(ranked[index - 1].fraction, fraction) !== 0)
      rank = index + 1;
    // Round only the displayed score; use integer math to avoid floating-point tie drift.
    const hundredths =
      (fraction.numerator * 200_000n + fraction.denominator) /
      (2n * fraction.denominator);
    return {
      name: team.name,
      logoUrl: team.logoUrl,
      rank,
      score: Number(hundredths) / 100,
    };
  });
}
