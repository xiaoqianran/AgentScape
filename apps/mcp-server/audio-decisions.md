# Optional actor audio decisions

This is a read-only extension of the existing authenticated `/actor-mcp` route. It does not listen to a microphone, collect audio from webpages or rooms, transcribe speech, generate audio, or change the world's spatial hearing model. Use `scene_perception` for the engine's audible cues and source direction. A classification or score is a model observation, not a physical fact or proof of a person's identity.

The trusted Node host constructs **one** optional audio decision client and shares it across actors, then passes it to `startServer({ audioDecisionClient })` or `startLocalAgentStack({ audioDecisionClient })`. The host owns that client and should close it at shutdown. Without it, the existing tools and dependencies are unchanged. Both `/mcp` and `/agent-mcp` stay unchanged even when it is configured. Navigation-only resident grants never receive these optional extension tools.

After the host has an authenticated Studio session and an existing `studio_actor_grant` response, register one authorized, in-memory PCM16 WAV clip:

```js
// Trusted host code only; never give the actor its binding object or the bytes.
const binding = app.actorBindings.authenticate(grant.token);
const receipt = app.actorAudio.provide(binding, {
  wav, // Uint8Array containing an already-authorized mono 16 kHz PCM16 WAV
  source: 'environment', // or player-upload, tv-media, tts-candidate
  ttlMs: 30_000, // optional; maximum 120 s
});
// Give the actor its own opaque receipt.clipId and its task, not the raw clip.
```

Use prepared audio or audio the user has authorized to capture **and process with the chosen provider**. The source label describes how the host obtained the clip; it is not inferred by the model. The server copies the WAV, keeps it only in memory, and removes it on expiry, revoke or server close. An actor can only refer to its own live grant's clips, even if it knows another clip ID. A new actor grant, world/runtime switch, session loss, expiry, or cancel does not transfer access. A host can call `app.actorAudio.revoke(binding, receipt.clipId)` to invalidate a clip immediately. Cancellation suppresses stale replies; it does not undo audio already sent to an external provider or guarantee remote inference stopped.

Once a grant has a live clip, its MCP tool list includes:

| Tool | Input beyond `clipIds` and `question` |
| --- | --- |
| `audio_classify` | `criteria`: 2–64 candidate names or named options. An `other` choice is often useful. |
| `audio_verify` | Optional yes/no criteria. For two clips, `audioRoles: ['reference','comparison']` gives their order. |
| `audio_score` | `criteria`: 2–10 levels from low to high. Optional increasing `scoreValues` maps indices to your desired scale. |

Each request accepts one or two clip IDs plus the optional `questionId` (default `q1`). The response contains `kind: 'audio-decision'`, model ID, normalized answers keyed by question ID, and bounded source receipts implementing only clip ID, source, registration and expiry times. No audio bytes, paths, provider config, owner tokens or world-write tools are added by this feature. Refresh `tools/list` after adding a clip to a grant.
