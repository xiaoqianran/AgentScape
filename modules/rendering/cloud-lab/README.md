# Cumulus environment preset

Adapts the deterministic ellipsoid scaffold and cumulus recipe from [Cloud Lab](https://github.com/lovisdotio/cloud-lab/tree/ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3/engine) (MIT, Lovis Odin; see LICENSE). The original WebGL renderer, noise binary, atmosphere and tone mapping are not embedded.

- Runtime environment authors can supply `createCumulusLayer()` from `modules/world/content/CloudPresets.js` to `createWeatherAtmosphere` as `cloudLayer` and expose its `clouds` as `rendering.volumetricClouds`. The renderer owns the texture and disposes it with the postFX graph.
- The built-in Cloudland Workshop selects the preset in the existing Studio world catalog. SDK managed SceneProject uses `environment:{type:'builtin',id:'cloudland-workshop'}`. Use an environment keyframe with `{weather:'clear',daylight:1,cloudSeed:18}` to configure the seed. The seed is a discrete unsigned 32-bit integer. It returns to the preset when omitted.
- Existing worlds are unchanged. The preset currently renders only on the existing WebGPU postFX path; WebGL2 and headless preserve the ordinary scene. No renderer switch, no collision shapes, no second animation loop, no cloud cast shadows. This is a reusable authoring preset with one curated catalog environment, not yet a runtime sky-picker for arbitrary existing worlds.
- 112×80×112 R8 field generated on seed changes, sampled by the existing depth-clipped HDR pass. Cumulus uses 64 steps; the legacy slab remains 20. A fixed pixel jitter and mirrored tile transforms reduce sampling bands/repetition.

Browser validation: `dev/experiments/world/volumetric-clouds-browser.mjs`, call `verifyVolumetricClouds({form:'cumulus'})` on the dev origin in a WebGPU-capable browser.
