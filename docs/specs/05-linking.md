# 05 — Linking videos

DVRs split recordings every few minutes, so a flight can end in `ORQA0722.MP4` and continue in
`ORQA0723.MP4`. A link says: the last segment of A and the first segment of B are one flight.

## Detecting a link automatically

A link from A to B is proposed when **all** of these hold:

- **LNK-01** `done` *Successor name.* B is A's successor by name: both names are identical except for
  one run of digits, and B's number is A's plus one. Compare the run that differs, not the first
  digit run (v1 compared the first one, so a date in the name broke it). Digit runs are compared
  as big integers or strings, never parsed into 32-bit numbers (v1 crashed on long timestamps).
- **LNK-02** `done` *Same folder, same container, same resolution and codec.* Without these, a
  stream-copy join is impossible anyway.
- **LNK-03** `done` *Signal at the seam.* A's last segment reaches the end of A, and B's first segment
  starts at 0 (both within `bridgeGapMs`). If either side is noise, the flight did not continue.
  This needs both videos to be scanned.
- **LNK-04** `done` *Visual continuity (confirmation).* The last frame of A and the first frame of B are
  similar: normalised cross-correlation at the classifier's preprocessing scale ≥ 0.7, or 0.5 to 0.7
  when the recording times follow on (LNK-06, which also decides when a join needs checking).
  Different resolutions mean "no link" rather than an error (v1 threw).

- **LNK-05** `done` v1 also required the similarity to be below 1.0, to reject black frames. In the new
  version that case is caught by the classifier (blank) and LNK-03, so the upper bound is dropped.
- **LNK-06** `done` *Recording times.* The container's creation time (`recordedAt`, MP4 `creation_time`)
  says when a recording started: B follows on when it starts within 3 s of A's start plus A's duration.
  File modification times (a DVR stops writing when the recording ends) only ever support a join, since
  copying and re-muxing change them; they follow on when B's modification time less B's duration is
  within 3 s of A's. AVI files from DVRs carry no creation time, and a creation time before 1995 comes
  from a clock that was never set (1970, 1904), so it is ignored. Together with LNK-04:
  - frames at least 0.7 alike: a join, unless the recording times say the videos are apart, which
    makes it a *join to check*;
  - frames 0.5 to 0.7 alike: a join when the recording times follow on, a join to check when only the
    file dates do, otherwise none;
  - frames less alike: none.

  A join to check is linked, and the app marks it (the timeline tab, the library row and the Flights
  panel) with the reason, until the user keeps or unlinks it. A link made by hand is never one.
  Measured on ORQA0214 to ORQA0217: each starts 1 s after the one before ends.

## Chains

- **LNK-07** `done` Links form chains of any length: A → B → C → … Each video links to at most one next
  video and is linked from at most one previous video. Cycles are rejected.
- **LNK-08** `done` A video whose only segment covers the whole video passes the flight through: the
  chain continues to its next video (v1 had a TODO for exactly this case).

## Manual control

- **LNK-09** `done` The user can link a video to any other video in the library, and unlink. A video
  cannot link to itself (v1 checked this).
- **LNK-10** `done` Auto-linking can be turned off (v1 setting kept). It runs after each scan and again
  after the neighbouring video is scanned, since LNK-03 needs both.
