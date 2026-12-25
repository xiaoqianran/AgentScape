# Optional rendering acceptance

From a checkout with the root dependencies installed:

```sh
npm --prefix sdk/gaussian run verify
npm --prefix sdk/fiber run verify -- --browser --webgpu
```

The first command packs and installs each adapter separately, checks its installation boundary, then uses its public exports. The second adds two real browser tests; supply `CHROMIUM_PATH` if using an existing Chromium. `--browser` mounts a React Three Fiber Canvas, checks the rendered scene's mesh annotation, and unmounts it. `--webgpu` loads local packed Core and Gaussian in one Three.js scene, then reads an actual WebGPU render target before adding splats, after drawing, and after removal. Neither skips a failed check. The default command requires neither browser nor GPU.

On a headless Linux machine with SwiftShader available, set `SOFTWARE_WEBGPU=1` to use the software backend. This verifies output and cleanup, not physical GPU performance. No display server, private webpage, cloud GPU or external scene asset is required.
