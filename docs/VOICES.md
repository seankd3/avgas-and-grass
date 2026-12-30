# Voices

Every character speaks with a neural voice rendered locally with **Kokoro-82M**. Nothing is sent to a cloud service. The shipped game plays pre-rendered clips. `npm run live` renders anything new on demand on the home desktop.

## No narrator

Sean, 2026-12-14: "I don't like the narrator… when we have radio, we can have radio calls and stuff, but we gotta do it through [the radio]."

Every spoken line has a physical source in the world (`src/career/radio.ts`):

- **Radio lines** play only from a powered set within earshot. That means the headset in the cockpit (the aircraft radio needs bus power), the cabin speaker when you stand by the airplane's open door, or the base-station speaker on the office porch. Over VHF the voice is band-limited to 300 to 3000 Hz, lightly driven and compressed, and sits on a static bed with a key-up click and a squelch tail. A weak signal mutes stretches of the voice under hiss.
- **A person's line** (`'person'` in the story data) comes from that person's body (`src/career/people`), who walks over if they aren't there already. It is heard only within 40 m, panned and dulled by distance in the open air, and muffled by the cabin. A passenger who speaks in flight is on the intercom instead. A person waits at most 90 seconds for you to be there, then the line is gone.
- **The crew radio** (`npm run live`, developer only) is a crew chief on VHF from the set on the pilot's glove and cockpit clip: in the headset when you sit in the cockpit, in the open otherwise.

Before this change, a person's line queued while the player was out of earshot of any radio. It then played later anywhere a radio could be heard, for example a stranded hunter's "Over here!" in the headset on the flight home. It played as clean browser speech with no source. The crew radio was a browser voice outside the game's audio.

## How it works

| Part | Where |
| --- | --- |
| Voice per character (Kokoro blend, pace, pitch) | `src/career/cast.ts`, `crewVoice` in `src/voice/library.ts` |
| Manifest lookup and joining clips | `src/voice/library.ts` |
| Fetching and decoding clips, live fallback | `src/voice/bank.ts` |
| VHF, intercom and loudspeaker chains, dropouts | `src/voice/fx.ts` |
| Every line the career can speak | `tools/voices/inventory.ts` |
| Rendering and the manifest | `tools/voices/build.mjs`, `tools/voices/remote.sh`, `tools/voices/kokoro.py` |
| On-demand voices for `npm run live` | `live/tts.ts`, `/__live/tts` in `live/plugin.ts` |

**Shipped clips.** `public/voices/manifest.json` lists every clip by speaker with its words. A line plays as one whole clip when it was rendered as written. If it has parts that change, it is joined from the fewest clips whose words run exactly through it. A clip's file name is a hash of the speaker's voice and the line's words, so a changed voice or line renders fresh.

**What is rendered.** The inventory builds every scenario and story chapter many times to find the places it can really use. It then renders each line whole for each of those. A blank that changes every time (a deadline, a fare, a customer, a load, a passenger's name) splits the line. The fixed parts are rendered as clips, and the blank is joined from a small vocabulary of numbers, names and places. Flight Service weather and other pilots' position reports are joined the same way, from places, digits, the phonetic alphabet, aircraft types and directions. A coverage test runs the real traffic generator 3,000 times against the shipped manifest.

**Speech synthesis fallback.** The browser voice only says a line that no clip covers. That happens only if the career gains a line or a vocabulary word that was never rendered; `src/voice/voice.test.ts` and the manifest catch that. Lines that fall back are listed in `voices.missed` in the dev console. The lines about the state of a strip (`src/career/ground.ts`) are in the inventory but not rendered yet, so they fall back. The coverage tests find all other chatter, story, rescue and routine lines covered.

**Live.** Under `npm run live`, a line no clip covers goes to `/__live/tts`. The dev server forwards it to the Kokoro service on the desktop and keeps the result in `~/.cache/gg-voices`, so each line is rendered once per voice.

## Numbers (2026-12-14)

- 782 clips for 19 characters, 5.99 MB of mono Ogg Opus at 24 kbit/s, plus an 89 KB manifest. Whole lines average about 5 s and 15 KB each.
- Marge has 262 clips, the three traffic pilots about 90 each (mostly joining words), Flight Service 91, and the rest 2 to 29 each.
- A full render takes about 40 minutes on the desktop GPU when the desktop is busy. A rerun only renders what changed.

## Rendering

```sh
tools/voices/remote.sh            # list the clips per speaker
tools/voices/remote.sh render     # render what's new on the desktop GPU, bring back public/voices
```

The desktop keeps every clip it has rendered in `~/gg/voices/out`. A rerun renders only new or changed lines, in one job on the desktop's `turn` GPU slot.

## The desktop service

`gg-voices.service` (a systemd user unit, `tools/voices/gg-voices.service`) serves Kokoro at `http://100.102.150.104:8796`, on the tailnet only. It keeps the model in memory (about 1.5 GB of RAM, capped at 3 GB) and borrows about 1 GB of the GPU only while speaking. After 90 s idle it gives the card back. If the card is full, it speaks on the CPU instead.

How fast a line comes back depends on how busy the desktop is. The desktop's QoS guardian runs it at nice 19. The crew radio waits up to 45 s for a rendered line, then says it with the browser voice. The clip still lands in the cache.

```sh
ssh sean-desktop systemctl --user status gg-voices
ssh sean-desktop systemctl --user disable --now gg-voices   # stop it
```

The model and environment live in `~/gg/voices/.venv` (Python 3.12, torch with CUDA for batch renders, kokoro 0.9.4). `GG_TTS_URL` points the dev server at another service, and `GG_TTS_CACHE` moves its cache.

## Licences

| What | Licence | Source |
| --- | --- | --- |
| Kokoro-82M weights | Apache-2.0 | huggingface.co/hexgrad/Kokoro-82M (model card `license: apache-2.0`) |
| Kokoro voice packs used (`voices/*.pt`, same repository) | Apache-2.0 | same |
| `kokoro` inference library 0.9.4 | Apache-2.0 | github.com/hexgrad/kokoro |
| `misaki` G2P (render time only) | Apache-2.0 | github.com/hexgrad/misaki |
| spaCy `en_core_web_sm` (render time only) | MIT | spacy.io |
| espeak-ng (render-time fallback for unknown words, not shipped) | GPL-3.0 | system package |

Only the rendered audio ships. The voice packs used are: af_heart, af_sarah, af_kore, af_aoede, af_nova, af_bella, af_sky, am_fenrir, am_michael, am_onyx, am_puck, am_echo, am_liam, am_eric, am_santa, bf_emma, bf_isabella, bm_george, bm_fable. They are all part of the Apache-2.0 repository.

## The cast

| Character | Kokoro blend | Pace | Pitch | Meant to sound |
| --- | --- | --- | --- | --- |
| Marge, base | af_heart 55%, af_sarah 45% | 1.00 | 0.96 | warm, practised dispatcher |
| Hank, mechanic | am_fenrir 60%, am_michael 40% | 0.90 | 0.90 | gruff, older, unhurried |
| Agnes, health aide | af_kore 60%, af_aoede 40% | 0.97 | 1.00 | plain-spoken, direct |
| Sgt. Dahl, troopers | am_michael 70%, am_onyx 30% | 1.04 | 0.97 | crisp, official |
| Ray Haskins, guide | am_puck 50%, am_fenrir 50% | 1.00 | 0.95 | outdoorsman |
| Joe Nicolai, fish camp | am_echo 50%, am_puck 50% | 0.90 | 0.97 | calm |
| Survivor | am_liam 60%, am_puck 40% | 1.10 | 1.02 | shaken, fast |
| Bev, lodge | af_nova 50%, af_bella 50% | 1.06 | 1.02 | brisk, brassy |
| Flight Service | am_michael 60%, am_eric 40% | 1.12 | 1.00 | fast, professional |
| Beaver pilot | am_fenrir | 1.06 | 0.93 | gravel |
| Cessna pilot | bf_emma 70%, bf_isabella 30% | 1.10 | 1.00 | British |
| Bush pilot | am_puck | 1.06 | 1.05 | younger |
| Royce Tulley | am_onyx 50%, am_fenrir 50% | 1.10 | 0.92 | fast-talking rival |
| Lloyd Brandt | am_onyx 60%, am_santa 40% | 0.90 | 0.88 | deep, slow |
| Ruth Haldane | af_bella 70%, af_heart 30% | 1.00 | 1.00 | steady |
| Sadie Haldane, nine | af_sky 70%, af_bella 30% | 1.06 | 1.15 | a child |
| Elsie Esai, elder | af_sarah 50%, af_kore 50% | 0.84 | 0.90 | old, slow |
| Elmer Pike, trapper | am_santa 60%, am_fenrir 40% | 0.86 | 0.88 | old, rough |
| Vern Iverson | am_eric 50%, am_michael 50% | 0.96 | 0.93 | neighbourly |
| Crew radio (dev) | bm_george 70%, bm_fable 30% | 1.06 | 1.00 | crew chief, unlike anyone in the story |

Pitch resamples the finished audio. It moves the formants with the pitch, so below 1 sounds like a bigger, older person and above 1 a smaller one. The pace is corrected so delivery keeps its speed.
