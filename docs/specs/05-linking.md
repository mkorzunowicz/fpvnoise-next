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
  similar: normalised cross-correlation at the classifier's preprocessing scale ≥ 0.7. Different
  resolutions mean "no link" rather than an error (v1 threw).

- **LNK-05** `done` v1 also required the similarity to be below 1.0, to reject black frames. In the new
  version that case is caught by the classifier (blank) and LNK-03, so the upper bound is dropped.
- **LNK-06** `todo` File timestamps MAY be used as a further check: B's creation time should be within a
  few seconds of A's modification time. Treat as optional, since copying files often resets these.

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
