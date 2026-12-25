# Private Modal Jev provider (Node host only)

Create **one** `createModalJevProvider({python})` per trusted host and share it through the audio decision client across authorized NPC sessions. `python` is an absolute path to a trusted Python 3 interpreter with the Modal SDK installed and an authorized Modal profile. Do not accept interpreter, app, class, credentials, local file paths or audio URLs from an agent. Nothing is added to Core's dependencies. The provider has no browser entry point, public HTTP endpoint, deploy command, or keepalive loop.

```js
import {createModalJevProvider} from './services/audio-providers/modal-jev/index.mjs';

const provider = createModalJevProvider({python: trustedHostConfig.python});
try {
  // Authorize access to each clip FIRST; use only permitted audio.
  const result = await provider.decide([{
    request: {task:'choice', question_id:'scene', question:'What is audible?',
              criteria:['door knock','other']},
    audio:[authorizedMono16kWavBytes.toString('base64')],
  }]);
  // result.results[0].answers.scene ; service time: result.seconds
} finally {
  provider.close(); // host shutdown, NOT after every NPC or batch
}
```

**Contract.** The wire format matches [modal-vllm-sglang at 4761b157](https://github.com/xiaoqianran/modal-vllm-sglang/tree/4761b15719854b374a2f909e7010b5b4c12aa9e2/models/020-qwen-audio-jev). `choice`, `noul` and `score` are decisions, not free-form text generation. A batch contains 1–2 items; each has 1–2 PCM16 mono 16 kHz WAV attachments totaling at most 60 seconds per item. The audio client and service perform full input validation; the transport additionally bounds messages. This deployment is the full Jev model, not the streaming Tiny model. A 160 ms input window is not an end-to-end latency guarantee.

**Warm operation.** Construction performs no cloud operation. On the first call a private Python process looks up the existing `020-qwen-audio-jev/Decision` class once; later batches use the same client handle. The remote service loads the model once *per container*. Its current bounds are zero minimum, one maximum, and a 60 s scaledown window. Handle reuse neither pins GPU memory nor proves the next call is warm. If authorized for GPU usage, run one warm-up batch, then the grouped suite immediately; report first-call wall time, subsequent wall times, and returned service time separately. Only server/container evidence confirms actual warm reuse. No default upload, telemetry or audio retention is introduced by this adapter; Modal and the remote deployment are separate systems.

**Failures.** The shared client owns scheduling. Direct concurrent calls return `JEV_BUSY`. Aborting before dispatch sends nothing; aborting after dispatch stops the caller waiting but the lane drains the original job before accepting another. Closing the provider or hitting its deadline stops the local process, **not necessarily the remote call or its charges**. Timeout, protocol or bridge failure closes the lane. Check the Modal job status before deliberately creating a new instance; the adapter does not retry. SDK errors are opaque (`JEV_REMOTE_FAILED`), not traced into a world. Only a trusted operator may override `appName`, `className`, or `timeoutMs`.

**Offline check.** Set `TEST_PYTHON` to an absolute Python 3 path and run `node --test services/audio-providers/modal-jev/index.test.mjs`. Tests launch the real pipe worker with a stand-in SDK and a silent synthetic WAV. No credentials, model downloads, GPU or network required. A successful offline test is not a deployment, quality evaluation or inference benchmark.
