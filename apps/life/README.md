# AgentScape Life · 晨光街区

Standalone player route: `/apps/life/` (root Vite development/build).
Uses the shared Engine SceneFacade, one district environment and real Commerce.
No Studio, iframe, GPU service or model provider is required. The five-place residential, café, shop, music hall and creation studio shell is composed from immutable place definitions; the actual
entities are independent stable-ID instances in district.js. All five share
one 38 x 15 m continuous collision floor. The new creation studio has an
actual UV-mapped display surface (creation_studio_display); the music hall
reserves the real piano position for the independently integrated asset.
M2 saves are upgraded by adding only missing M3 fixtures and writing envelope
version 3 after successful restoration. Existing ownership and orders survive.

First play: choose 咖啡店, produce one coffee, pick it up, deliver to the
customer's table. The order is completed by the engine's physical-support
check. Explicit save uses a single world package. The current browser profile
owns that local save.

If the independently supplied LifeEconomy module is present at build time,
the client can claim wages, buy the existing lamp, and move it physically to
the home desk. If it is absent (this isolated branch), the controls are
disabled; no fake credits or purchase receipts are generated. Economic
integration is now enabled in the combined first-slice branch: one
production Chromium test starts at balance 0, physically fulfils a coffee order,
claims 12 once, buys the existing lamp for 8, moves it to the actual home desk,
saves and reloads at balance 4 with delivery, inventory and receipt guards intact.
No fake award or purchase state is held by the UI; it saves the world before
reporting the completed wage/purchase/place. The resident clock is a separate
validated domain component, not yet connected to daily player progression.

### Opt-in local resident movement (M3B)
- Ordinary `/apps/life/` owns one managed runtime and one canvas; residents A
  (`life_resident_a`) and B (`life_resident_b`) are saved physical agents.
- Start the existing localhost MCP server, call `studio_pair_create` as its owner,
  open 本机居民连接, enter the local MCP address and short-lived pair code, then click
  配对. The browser never receives an owner bearer. The default is disconnected.
- Use the paired worldSessionId with `studio_actor_grant` for either resident
  (short TTL). Independent clients use their own returned bearer on `/actor-mcp`
  and call `scene_perception`, then `scene_interact` navigate or navigate_route,
  then poll their own `scene_job`. No player, other entities, global owner
  operations, arbitrary project actions or carry are admitted.
- Player actions and saving wait for resident jobs to settle; disconnect
  revokes the paired session and cancels its active jobs. New load is unpaired,
  with a new runtime ID; save persists only the world, not any authentication.
  Abrupt process death relies on the existing broker heartbeat bound (60s).
- Actual Chromium acceptance uses two independent Node MCP strategy processes,
  not LLMs. Managed carry/creative world operations through this restricted
  session remain intentionally unavailable; M3A tests those capabilities in its
  independent native collaboration fixture.

The scene is greybox, not a released game. Day transitions, residents' actual
autonomy, full lifecycle, mobile controls, asset polish, and standalone SDK
distribution are outside this slice.
