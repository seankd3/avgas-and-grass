# Sound

All game audio runs on one `AudioContext`, owned by `Sound` in `src/audio.ts`. Nothing is
sampled or downloaded: the airplane is synthesized live in an AudioWorklet (`synth.ts`), and
the mixer (`mixer.ts`) places every sound inside or outside the cabin.

## The airplane

`Sound.update(state)` is called once per frame. Only `power` and `speed` are required; every
other field has a sensible default, so the old `update(power, speed, run)` still works.

| Field | Meaning |
| --- | --- |
| `power`, `speed` | throttle 0..1, airspeed m/s |
| `run` | false while paused or in menus: the airplane fades out and engine time stops |
| `engine` | ignition on (default). Off → on cranks and starts; on → off shuts down |
| `crash` | prop strike: the engine stops dead |
| `ground`, `surface` | wheels down; `'gravel'` (strip), `'rough'` (off strip), `'grass'` |
| `groundSpeed` | m/s over the ground, for the tyres (defaults to `speed`) |
| `brake` | 0..1 or boolean |
| `touchdown` | sink rate of the last touchdown (`Plane.touchdown`); a thump plays when `ground` goes true |
| `vy`, `pitch`, `heading` | for the stall warning and the prop's yaw wobble |
| `door` | door or window open, 0..1 |
| `mixture`, `carbHeat`, `icing`, `roughness` | optional engine health; default smooth |
| `inside` | seated in the cabin; defaults to whether the listener is at the pilot's seat |
| `listener`, `aircraft` | `{ position, quaternion }` of the camera and the airplane root (any `Object3D`) |

`settle(state)` jumps the engine to warm steady running for a state (live reloads).
`engineState` reports phase (`off`, `cranking`, `running`, `stopping`), rpm and warmth.
`stallWarning` picks `'horn'` (Piper electric horn, default) or `'reed'`. `headset` (default
off) puts a passive headset on the pilot. `volume` and `muted` act on the whole mix.

The engine model (`engine.ts`) is a Lycoming O-360 on a fixed-pitch climb prop: idle 650 rpm,
2300 static, about 2450 in the climb, 2700 at full throttle near 100 kt, about 1100 idling in a
60 kt glide. Power strokes come at rpm/60 × 2 Hz and blade passes at the same rate.

## The mix: routing your own sounds

Connect your nodes to a bus instead of `ctx.destination`:

```ts
const input = sound.bus('environment') // undefined until the sound has started
if (input) myGain.connect(input)
```

| Bus | Use for | Inside the cabin |
| --- | --- | --- |
| `engine` | engine and prop | through the fabric and firewall, then the cabin |
| `environment` | wind, rain and hail on the airframe, wildlife, anything outdoors | same |
| `effects` | cockpit sounds: switches, warnings, clicks | straight into the cabin |
| `radio` | radio, dispatcher, intercom | headset on: directly in the ears; off: the cabin speaker |

Outside (on foot, chase view) the exterior buses play unfiltered and `effects` passes straight
through. Do your own panning and distance for point sources; the mixer only applies the cabin.
The master has a 28 Hz high-pass, a gentle -3 dB shelf above 6.5 kHz, a compressor, a limiter
and a soft clipper, with peaks around -3 dBFS, so sources do not need their own limiting. Keep
each source's level reasonable: cruise in the cabin sits near -17 dBFS RMS. Sounds that are
already placed (the radio's static) can use `sound.mixer.input`, which feeds the master directly.
Anything connected to `ctx.destination` skips the limiter.

The context runs with `latencyHint: 'playback'` (about 85 ms of output buffer) so a stalling
main thread on a hot laptop cannot starve it. Never drive audio from the frame loop with steps:
schedule envelopes on the audio clock, and glide per-frame values with `setTargetAtTime` over
at least half a frame. Inside the cabin the airplane's panners use equal power instead of HRTF;
the cabin filter would hide the difference and HRTF costs much of the audio thread.

`sound.context` and `sound.muted` still work as before for code that builds on the context.

## Listening offline

`scenarios.ts` scripts flights (start, idle, run-up, takeoff on gravel, climb, cruise with head
turns and the door opening, idle descent, stall warning, touchdown, shutdown, walk-around).
With the dev server running, `node tests/audio.mjs http://127.0.0.1:5177 artifacts/audio`
renders each through an OfflineAudioContext in headless Chrome and writes WAV files, a full
spectrogram and a 0-600 Hz one showing the power strokes (needs `ffmpeg`).

## Guns

The shotgun and revolver (`firearms.ts`) are synthesized in plain JavaScript into sample
buffers, a piece at a time in the background after the walk starts, so a shot costs two buffer
sources: the close sound (blast, body, the action rattling) and its tail (ground and trees,
then the valley walls answering over a rolling rumble). Tails render at 24 kHz. Each sound has
a few variants, and playback varies pitch and level a little. `src/player/effects.ts` plays
them on a gun bus with its own soft clipper (`softClip`), so stacked shots never clip; the
guns do not go through the mixer. `node tests/gunsound.mjs [dir]` writes every gun sound and
two firing sequences as WAV files (default `/tmp/gg-gunsound`).
