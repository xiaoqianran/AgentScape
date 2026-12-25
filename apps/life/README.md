# AgentScape Life · 晨光街区

Standalone player route: `/apps/life/` (root Vite development/build).
Uses the shared Engine SceneFacade, one district environment and real Commerce.
No Studio, iframe, GPU service or model provider is required. The residential,
café and shop shell is composed from immutable place definitions; the actual
entities are independent stable-ID instances in district.js.

First play: choose 咖啡店, produce one coffee, pick it up, deliver to the
customer's table. The order is completed by the engine's physical-support
check. Explicit save uses a single world package. The current browser profile
owns that local save.

If the independently supplied LifeEconomy module is present at build time,
the client can claim wages, buy the existing lamp, and move it physically to
the home desk. If it is absent (this isolated branch), the controls are
disabled; no fake credits or purchase receipts are generated. Economic
integration must be tested again after combining branches.

The scene is greybox, not a released game. Day transitions, residents' actual
autonomy, full lifecycle, mobile controls, asset polish, and standalone SDK
distribution are outside this slice.
