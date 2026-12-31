import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import { ApiError } from "../src/server/http/errors";
import { csvCell, attendanceCsv } from "../src/server/services/csv";
import { rankTeams, validateScores } from "../src/server/services/scoring";
import {
  readImageUpload,
  sanitizeImage,
  maxImageBytes,
} from "../src/server/storage/images";

test("scoring validates every criterion and exact hundredths", () => {
  const criteria = [
    { id: "a", maxScoreHundredths: 1000 },
    { id: "b", maxScoreHundredths: 2000 },
  ];
  assert.deepEqual(
    validateScores(criteria, [
      { criterionId: "a", score: 8.25 },
      { criterionId: "b", score: 17 },
    ]),
    [
      { criterionId: "a", scoreHundredths: 825, maxScoreHundredths: 1000 },
      { criterionId: "b", scoreHundredths: 1700, maxScoreHundredths: 2000 },
    ],
  );
  const invalid = [
    [{ criterionId: "a", score: 8 }],
    [
      { criterionId: "a", score: 8 },
      { criterionId: "a", score: 8 },
    ],
    [
      { criterionId: "a", score: 8 },
      { criterionId: "c", score: 17 },
    ],
    ...[-1, 10.01, Number.NaN, Number.POSITIVE_INFINITY, 8.001, 1e-9].map(
      (score) => [
        { criterionId: "a", score },
        { criterionId: "b", score: 17 },
      ],
    ),
  ];
  for (const scores of invalid)
    assert.throws(
      () => validateScores(criteria, scores),
      (error) => error instanceof ApiError && error.status === 422,
    );
});

test("equal-round normalization, missing scores, exact rank ties and editing fixtures", () => {
  const teams = ["a", "b", "c", "d"].map((id) => ({
    id,
    name: id,
    logoUrl: null,
  }));
  const rounds = [
    { id: "r1", maxScoreHundredths: 1000 },
    { id: "r2", maxScoreHundredths: 2000 },
  ];
  const totals = [
    { teamId: "a", roundId: "r1", scoreHundredths: 800 },
    { teamId: "a", roundId: "r2", scoreHundredths: 1500 },
    { teamId: "b", roundId: "r1", scoreHundredths: 900 },
    { teamId: "c", roundId: "r1", scoreHundredths: 800 },
    { teamId: "c", roundId: "r2", scoreHundredths: 1500 },
  ];
  assert.deepEqual(
    rankTeams(teams, rounds, totals).map(({ name, rank, score }) => [
      name,
      rank,
      score,
    ]),
    [
      ["a", 1, 775],
      ["c", 1, 775],
      ["b", 3, 450],
      ["d", 4, 0],
    ],
  );
  assert.equal(
    rankTeams([teams[0]], rounds, [
      { teamId: "a", roundId: "r1", scoreHundredths: 1000 },
      { teamId: "a", roundId: "r2", scoreHundredths: 2000 },
    ])[0].score,
    1000,
  );
  // Both scores display as 500.00, but the higher exact score must rank first.
  const close = rankTeams(
    teams.slice(0, 2),
    [{ id: "r", maxScoreHundredths: 100_000_000 }],
    [
      { teamId: "a", roundId: "r", scoreHundredths: 50_000_000 },
      { teamId: "b", roundId: "r", scoreHundredths: 50_000_001 },
    ],
  );
  assert.deepEqual(
    close.map(({ name, rank, score }) => [name, rank, score]),
    [
      ["b", 1, 500],
      ["a", 2, 500],
    ],
  );
});

test("CSV escapes quotes, commas, newlines and formula injection", () => {
  assert.equal(csvCell('Club, "A"'), '"Club, ""A"""');
  assert.equal(csvCell("=2+2"), '"\'=2+2"');
  assert.equal(csvCell("\t=1"), '"\'\t=1"');
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
  assert.match(
    attendanceCsv([
      {
        teamId: "a",
        teamName: "Club",
        day: 2,
        version: 1,
        members: [{ id: "b", memberId: "b", name: "Demo", status: "UNMARKED" }],
      },
    ]),
    /"2","Club","b","Demo","UNMARKED"/,
  );
});

test("image uploads decode and re-encode only supported actual content", async () => {
  const png = await sharp({
    create: { width: 4, height: 4, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const safe = await sanitizeImage(png, "image/png", true);
  assert.equal((await sharp(safe).metadata()).format, "webp");
  const jpeg = await sharp(png)
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
  assert.ok((await sharp(jpeg).metadata()).exif);
  const normalizedJpeg = await sanitizeImage(jpeg, "image/jpeg", true);
  assert.equal((await sharp(normalizedJpeg).metadata()).exif, undefined);
  assert.equal(
    (await sharp(await sanitizeImage(safe, "image/webp", true)).metadata())
      .format,
    "webp",
  );
  const form = new FormData();
  form.append(
    "file",
    new File([new Uint8Array(png)], "synthetic.png", { type: "image/png" }),
  );
  const request = new Request("http://localhost", {
    method: "POST",
    body: form,
  });
  request.headers.set(
    "Content-Type",
    request.headers
      .get("Content-Type")!
      .replace("multipart/form-data", "Multipart/Form-Data"),
  );
  assert.equal(
    (await sharp(await readImageUpload(request, true)).metadata()).format,
    "webp",
  );
  await assert.rejects(
    sanitizeImage(png, "image/jpeg", false),
    (error) => error instanceof ApiError && error.status === 415,
  );
  await assert.rejects(
    sanitizeImage(Buffer.from("<svg/>"), "image/svg+xml", true),
    (error) => error instanceof ApiError && error.status === 415,
  );
  await assert.rejects(
    sanitizeImage(Buffer.alloc(maxImageBytes + 1), "image/png", true),
    (error) => error instanceof ApiError && error.status === 413,
  );
  await assert.rejects(
    sanitizeImage(Buffer.from("not an image"), "image/png", true),
    (error) => error instanceof ApiError && error.status === 422,
  );
});

test("photographic payment evidence remains within the hosting upload ceiling", async () => {
  const width = 1800,
    height = 1800;
  const jpeg = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .jpeg({ quality: 85 })
    .toBuffer();
  assert.ok(jpeg.length <= maxImageBytes);
  const normalized = await sanitizeImage(jpeg, "image/jpeg", false);
  assert.ok(normalized.length <= maxImageBytes);
  const metadata = await sharp(normalized).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, width);
});
