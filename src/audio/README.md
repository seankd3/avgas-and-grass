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
| `wheels` | optional left, right and tail wheel contacts. Each tyre has its own load, surface, scrub and touchdown |
| `spray` | brief rush of water from each tyre crossing a puddle, in the same order |
| `brake` | 0..1 or boolean |
| `touchdown` | sink rate of the last touchdown (`Plane.touchdown`); a thump plays when `ground` goes true |
| `vy`, `pitch`, `heading` | for the stall warning and the prop's yaw wobble |
| `door` | door or window open, 0..1 |
| `mixture`, `carbHeat`, `icing`, `roughness` | optional engine health; default smooth |
| `inside` | seated in the cabin; defaults to whether the listener is at the pilot's seat |
| `listener`, `aircraft` | `{ position, quaternion }` of the camera and the airplane root (any `Object3D`) |
| `rain`, `snow`, `wind`, `river` | weather and land around the listener, 0..1 each; default 0 (dry, calm, no water) |
| `altitudeAgl` | the listener's height above the ground, m (default 0) |

NaN or an infinity in any weather field holds its last value; an AudioParam never sees one.

## Weather and the wilderness

The worklet also renders a stereo bed for the `environment` bus, so the cabin shapes it like
everything else outside. It has its own noise generator: with every weather field at 0 the
airplane's sound is sample for sample what it was, and the bed writes exact zeros and does no
work.

- **Rain on the airframe** follows how close the listener is to the seat: full in the cabin,
  partly standing beside the wing, gone a few steps away. Sharp ticks on the Plexiglas and the
  aluminium leading edges come faster and harder with airspeed (drops strike at their fall speed
  combined with the airspeed); the taut fabric panels of the wing and fuselage drum between about
  120 and 460 Hz; a downpour roars.
- **Rain in the open** is a wash of drops on gravel and moss with plinks in the puddles.
- **Wind** sighs through the spruce in slow gusts, higher in pitch as they build, with the trunks'
  low rumble. **Snow** is a faint whisper of flakes and a hush that dulls the wind and the river.
- **A river** rushes over its gravel bars with bubbling in the riffles.

Trees, river and ground splashes fade with `altitudeAgl` and are gone by 120 to 150 m. Levels
before the cabin: a downpour in the cabin about 8 dB under cruise, wind and river at half strength
around -44 dBFS, below an idling engine. Offline scenarios: `rainstorm`, `wilderness`,
`departure`.

## Rough running

`roughness` (and lean mixture or carb ice through the engine model) makes the engine miss. A
fouled plug picks one cylinder: it burns late and weak on its other plug and skips more often as
roughness rises, once every two turns, which you hear as a lope. Water or ice makes every
cylinder skip for a few strokes before the engine catches with a bang. Each skipped stroke slows
the crank for a moment, rocks the engine on its mounts and rattles the cowling, and the unburnt
charge sometimes pops in the hot stack. At roughness 0 none of this runs. Offline: `misfire`.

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
| `people` | someone talking beside the player | same as `effects` |

Outside (on foot, chase view) the exterior buses play unfiltered and `effects` passes straight
through. Do your own panning and distance for point sources; the mixer only applies the cabin.
The master has a 28 Hz high-pass, a gentle -3 dB shelf above 6.5 kHz, a compressor, a limiter
and a soft clipper, with peaks around -3 dBFS, so sources do not need their own limiting. Keep
each source's level reasonable: cruise in the cabin sits near -17 dBFS RMS. Sounds that are
already placed (the radio's static) can use `sound.mixer.input`, which feeds the master directly.
Anything connected to `ctx.destination` skips the limiter.

The settings have a volume each for voices (`radio`, `people`, and `mixer.voices` for the career
radio, which places its own sound), the engine, and the world (`environment` and `effects`).
`Sound.levels` sets all three.

The context runs with `latencyHint: 'playback'` (about 85 ms of output buffer) so a stalling
main thread on a hot laptop cannot starve it. Never drive audio from the frame loop with steps:
schedule envelopes on the audio clock, and glide per-frame values with `setTargetAtTime` over
at least half a frame. Inside the cabin the airplane's panners use equal power instead of HRTF;
the cabin filter would hide the difference and HRTF costs much of the audio thread.

`sound.context` and `sound.muted` still work as before for code that builds on the context.

## Animals and the wild

Everything alive outdoors goes into the `environment` bus through `pointSource` (`point.ts`): a
panner that follows its source and the listener's head, air absorption, and a level the caller
sets. It uses HRTF outside and equal power in the cabin.

- **Animals you can meet** (`src/wildlife/audio.ts`) call from their own bodies. Four voices play
  at once. A new call takes the place of the quietest one, and one aimed at the pilot outranks all
  others.
- **Animals you only hear** (`soundscape.ts`): loon, varied thrush, horned owl, wolves, chickadee,
  red squirrel and sandhill crane, each with its season, hours, ground, and the wind it falls
  silent in (`habits`). Rounds are seeded by the career. A caller keeps one spot for a whole bout.
  Mosquitoes whine about the head on warm, still summer days in wet brush.
- **Hush**: a gunshot, a bear within 90 m or a running engine silences everything but distant
  wolves, and it comes back over about two minutes. Silence with no cause you know of means a bear.

The calls are baked in a worker (`calls.ts`) at 22 kHz, about 5 MB in all with the two loops.

## The place around you

`Surroundings` (`rooms.ts`) answers sounds the way the place would, through the environment bus so
the cabin muffles it. Connect a source to one of `sends(ctx)` in `space.ts` as well as to its bus:

| Send | Use for | Answered by |
| --- | --- | --- |
| `shot` | guns, thunder, a crash | the land and rooms |
| `call` | a bark, a whistle, a shout | the land and rooms, more quietly |
| `near` | footsteps, handling | rooms only |

The engine bus is always sent. Send world sounds before any panning; an echo has its own direction.

**Echoes** (`echo.ts`). One ray a frame is walked out over the real ground, 16 bearings and then a
closer look square on to each slope found. A slope that faces back within 800 m takes one of six
delay lines: `2d / 343` seconds, quieter and duller with distance, softer from trees, tundra and
snow. Lines follow the distance while you move. A line changes slope only after fading out. In open
country the input is unplugged and nothing runs.

**Rooms** (`rooms.ts`). The roof overhead (`src/weather/shelter.ts`) says which room you are in. Each
has a response worked out from its size and lining: reflections up to three bounces, then a tail decaying at the Eyring time. One
convolver holds the room you are in and is unplugged outdoors.

**Snow** (`snowHush`) follows the weight of lying and falling snow that builds carry
(`snowLoadPa`). It softens the slopes, the echoes and the highs of everything outdoors.

`src/audio/echo.test.ts` renders the real node graph offline and writes WAV files to
`artifacts/echo`.

## Listening offline

`scenarios.ts` scripts flights (start, idle, run-up, takeoff on gravel, climb, cruise with head
turns and the door opening, idle descent, stall warning, touchdown, shutdown, walk-around).
With the dev server running, `node tests/audio.mjs http://127.0.0.1:5177 artifacts/audio`
renders each through an OfflineAudioContext in headless Chrome and writes WAV files, a full
spectrogram and a 0-600 Hz one showing the power strokes (needs `ffmpeg`).

## Guns

The shotgun and revolver (`firearms.ts`) are synthesized in plain JavaScript into sample
buffers, a piece at a time in the background after the walk starts, so a shot costs two buffer
sources: the close sound (blast, body, the action rattling) and its tail (the ground and trees
close by). The hills answer through the echoes above. Tails render at 24 kHz. Each sound has
a few variants, and playback varies pitch and level a little. `src/player/effects.ts` plays
them on a gun bus with its own soft clipper (`softClip`), so stacked shots never clip; the
guns do not go through the mixer. `node tests/gunsound.mjs [dir]` writes every gun sound and
two firing sequences as WAV files (default `/tmp/gg-gunsound`).

## The cassette players

`src/cockpit/tape.ts` puts one player on the dash and one on the hangar workbench. The five pieces on
the three tapes are original and played by `tape.ts`: plucked delay lines, a few sine partials, and
the hiss and narrow band of a worn cassette. A side takes about half a second of work in
`tape.worker.ts` when its tape first plays. `src/cockpit/deck.ts` is the works: keys, tape position,
and a motor that drags when the bus sags and stops when it dies. Its wow is added at playback. The
airplane's player goes to `effects`, so the cabin and headset muffle it, and the hangar's to
`environment`. `node tests/tapes.mjs [dir] [seconds] [tape]` writes WAV files (default
`artifacts/tapes`).
