# Evolution video

These tools make the videos about how the game was built:

- `render.mjs` flies one continuous flight along a recorded track. As the flight goes on, the
  game's code moves forward through its git history. Segment *i* of the flight is drawn by
  commit *i*.
- `montage.mjs` makes a time-lapse from the live session's frames, with optional captions of
  what Sean said and what changed. It also writes a markdown index of saved clips.
- `synth.mjs` flies a test track from Spruce Creek to Otter Bar with the game's own flight
  model. Use it to try the renderer before a real recording exists.

Do all rendering on the home desktop (`ssh sean-desktop`), not on the laptop.

## 1. Record a flight

The recorder is `src/record/recorder.ts`. During `npm run live` it samples the airplane
(position, heading, pitch, bank, speed, throttle, trim, ground) and the pilot's view
(cockpit or chase, look angles, lens, binoculars) at 30 Hz. It posts the samples every 2 s to
`POST /__live/track/<id>`. `live/plugin.ts` appends them to `.live/tracks/<id>.jsonl`.

- Each browser tab is one track. The track id is the time the tab started.
- Menus, pauses, walking and a hidden tab are left out of the track.
- While the server is down, the recorder keeps up to 30 minutes of samples and sends them
  later.

To capture a canonical flight, fly it once with `npm run live`. Then copy the newest file in
`.live/tracks/`.

## 2. Put the history and the tools on the desktop

Run these commands on the laptop:

```sh
git -C ~/Projects/gravel-and-gasoline-live bundle create /tmp/gg.bundle refs/heads/live
ssh sean-desktop 'mkdir -p ~/gg/evolution'
scp /tmp/gg.bundle sean-desktop:gg/evolution/
ssh sean-desktop 'cd ~/gg/evolution && rm -rf repo && git clone -q gg.bundle repo && cd repo && git checkout -q live && ln -s ~/gg/base/node_modules node_modules'
rsync -a ~/.t3/worktrees/gg-evolution/tools/ sean-desktop:gg/evolution/repo/tools/
rsync -a ~/Projects/gravel-and-gasoline-live/.live/tracks/ sean-desktop:gg/evolution/repo/.live/tracks/
```

Each run exports every commit with `git archive`, so the files checked out in `repo` do not
matter. Only the history and `tools/` are used.

## 3. Render

Run these commands on the desktop in `~/gg/evolution/repo`:

```sh
# The proof: the synthetic flight, 36 s of video, 8 versions picked evenly from history
node tools/evolution/synth.mjs
node tools/evolution/render.mjs --track .live/tracks/synthetic-spruce-otter.jsonl \
  --start 3 --duration 36 --pick 8 --captions --work ~/gg/evolution/work \
  --out ~/gg/evolution/evolution-proof.mp4

# The real one: the longest flight in a recorded track, every commit that touched src/ or index.html
node tools/evolution/render.mjs --track .live/tracks/<id>.jsonl --captions \
  --work ~/gg/evolution/work --out ~/gg/evolution/evolution.mp4
```

Then copy the video back to the laptop:
`scp sean-desktop:gg/evolution/evolution.mp4 ~/Videos/gravel-and-gasoline/`

| Option | Default | Meaning |
| --- | --- | --- |
| `--track` | (required) | A recorded `.jsonl` track |
| `--flight` | `longest` | Which flight in the track to use. A jump of more than 40 m (a restart) starts a new flight. Use an index (`0`, `1`, …) or `longest`. |
| `--start`, `--duration` | `0`, rest of flight | The part of the flight to render, in seconds of flight time. Pauses are already removed. |
| `--speed` | `1` | Flight seconds per video second |
| `--from`, `--ref` | `5c296e7`, `live` | Use every commit in this range that touched `src/` or `index.html` |
| `--commits` | | Use these commits instead, comma separated |
| `--pick` | all | Spread N commits evenly across the list, keeping the first and last |
| `--view` | `cockpit` | `cockpit` always flies from the pilot's seat. `track` follows the recorded cockpit or chase toggle. |
| `--fade` | `0.5` | Crossfade at each version change, in seconds. `0` makes hard cuts. |
| `--captions` | off | Lower third with the commit time, short SHA and subject |
| `--jobs` | `1` | Segments to render at the same time |
| `--width`, `--height`, `--fps` | `1920`, `1080`, `60` | Output size and frame rate |
| `--preroll` | `1` | Seconds of frames rendered and discarded before each segment, so shaders and smoothing settle |
| `--port` | `5320` | Static server for the builds. Use 5320–5329 on the desktop. |
| `--work` | `artifacts/evolution` | Builds, segments and `manifest.json` |
| `--rebuild`, `--build-only` | | Ignore cached builds, or only build |

### How it works

1. **Build each commit.** The renderer runs `git archive` for the commit into
   `work/src/<sha>`, links the shared `node_modules` and runs `vite build` with its own config.
   It ignores the commit's config. `replay.mjs` is the only plugin:
   - An inline script in `<head>` runs before the game. It freezes `performance.now`,
     `Date.now` and `requestAnimationFrame`, seeds `Math.random`, hides the GPU timer so the
     resolution stays native, and hides the HUD and dev UI (`#hud`, `#radio`, `#landed`,
     `#ask`, `#tools`, `#overlay`, `#aim` and others).
   - The module that exports `class Plane` gets `__ggReplay.install(Plane)`. This replaces
     `Plane.prototype.tick` so the airplane's fields come from the track. The airplane also
     never crashes and never finishes a flight.
   - `updateCamera()` gets a guarded hook at its start that sets `cockpit`, `orbit`, `tilt`,
     `lens` and `binoculars` from the track. Each assignment is in its own `try`, so a commit
     without one of these variables keeps its own value.
2. **Render the segments.** The renderer serves the builds, opens headless Chrome on the GPU
   (Vulkan ANGLE) and loads one build per segment. It clicks `#start`, then steps the game
   exactly one frame per video frame with the track's state for that frame. It captures each
   frame with CDP. The JPEG frames go into `work/segments/NNN.nut` without re-encoding. All
   segments except the last render `--fade` extra seconds for the crossfade.
3. **Join.** ffmpeg adds the captions to each segment and crossfades each segment into the
   next. Both segments show the same moment of the flight during the fade. The output is
   H.264, CRF 18.

When a version fails, the previous one is held. If a commit fails to build, or its page stops
drawing frames, opens a dialog or never loads, the renderer marks that commit as crashed. It
renders that segment with the latest earlier version that works and gives it no caption.
`work/manifest.json` records which version drew each segment and why one was held.

Rendering speed depends on how busy the desktop is. Each segment's log line splits its time
into loading, stepping, capturing and writing. The proof below took 13.3 s of wall time per
second of 1080p60 video: 10.5 s to render the frames and 2.6 s for the final encode. It ran
with `--jobs 3` while other work kept the desktop's load average at 40–58. Capture is the
slowest step, at 110–250 ms per frame. Stepping the game takes 10–40 ms. A real flight of
10 minutes would take about 2.2 hours at that rate. Segments are stored as JPEG frames at about
25 MB per second of video.

## 4. Time-lapse and clip index

```sh
# On the desktop, after copying the live session's frames and notes:
rsync -a ~/Projects/gravel-and-gasoline-live/.live/notes ~/Projects/gravel-and-gasoline-live/.live/log.jsonl sean-desktop:gg/evolution/repo/.live/
ssh sean-desktop 'cd ~/gg/evolution/repo && node tools/evolution/montage.mjs --captions --no-index --out ~/gg/evolution/timelapse.mp4'

# On the laptop (light: ffprobe and git log only), index the saved clips:
node tools/evolution/montage.mjs --index-only --live ~/Projects/gravel-and-gasoline-live/.live --repo ~/Projects/gravel-and-gasoline-live
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--live` | `<repo>/.live` | Contains `notes/tl-*.jpg` and `log.jsonl` |
| `--fps` | `8` | Time-lapse frames per second of video |
| `--captions` | off | What Sean said, at the bottom, and what changed, at the top left (`git log` subjects), with the time of day in the top right corner |
| `--words` | `4` | Skip voice notes shorter than this many words |
| `--clips`, `--index` | `~/Videos/gravel-and-gasoline/clips`, `<clips>/index.md` | Where the clips are and where the index goes |
| `--index-only`, `--no-index` | | Do only one of the two jobs |

The index matches each clip to the last commit on `live` that landed (by committer date)
before the clip started. The start is the save time from a `Replay_YYYY-MM-DD_HH-MM-SS` file
name, read in the laptop's time zone, or else the file's modified time, minus the clip's
length. The index also lists the voice notes Sean recorded during the clip.
