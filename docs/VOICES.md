# Radio audio

Flight Service and three anonymous traffic channels use pre-rendered Kokoro clips. All gameplay speech comes through a powered receiver. In the cockpit you hear the headset, beside the airplane its cabin speaker, and on the porch the office set. There is no narrator or in-person dialogue.

- `src/career/chatter.ts` builds traffic and weather reports from local conditions. `src/career/model.ts` answers requests for weather, holds and freight returns.
- `src/career/radio.ts` handles reception, masking, static and squelch. The developer crew radio remains separate.
- `tools/voices/inventory.ts` collects the vocabulary. The build writes only those clips to `public/voices`. The library joins the fewest clips matching the requested words. The development server can fill gaps locally, then browser speech is the fallback.
- `src/voice/voice.test.ts` checks the shipped manifest against generated traffic.

## Rendering

```sh
tools/voices/remote.sh            # list the clips per speaker
tools/voices/remote.sh render     # render what's new on the desktop GPU, bring back public/voices
```

The desktop keeps every clip it has rendered in `~/gg/voices/out`. A rerun renders only new or changed lines, in one job on the desktop's `turn` GPU slot.
