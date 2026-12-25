# Life economy (M2)

The playable economy uses integer fictional credits. It is a game-domain
consumer of the existing Scene facade; it is not a second commerce engine.

## Data and instances

A trusted Life host supplies one resident, opening balance, fixed wages by
product and fixed prices with the actual offered instance IDs. The codec keeps
those definitions separate from the mutable balance and business receipts.
The definition is installed once per world (not overwritten on restart).
Ownership and available stock are derived from purchase receipts. A purchase
does not spawn a copy or teleport the item.

This separation follows [Godot Resources](https://docs.godotengine.org/en/stable/tutorials/scripting/resources.html)
(data independent of its behavior) and [Unity prefabs](https://docs.unity.com/en-us/engine/6000.0/manual/working-with-gameobjects/prefabs/introduction)
(reusable source assets with individual instances). Here existing AgentScape
asset definitions, entity IDs and world state already fulfill those roles:
no new template system is needed.

## Trusted Life host contract

- Pass `lifeEconomyCodec` to Scene open and reopen.
- Once a fresh district has a resident and stock entities, call
  `initializeLifeEconomy(scene,{actorId,openingBalance,wages,stock})`.
  Wages are `{productId,amount}`, stock is
  `{sku,price,entityId,shopSupportId?}`.
- Bind the host-authenticated resident via `createLifeEconomy(scene,{actorId})`.
  Read `status()`. Call `claimWage({orderId})` or
  `buy({sku,requestId})` with no user-supplied amount or actor.
- A wage is due only for an existing Commerce order in the completed state
  assigned to that resident. Commerce itself verifies the physical object,
  carry state and delivery support. Claiming again returns the original receipt.
- Buying requires an existing, active, unheld stock object and, where specified,
  the physical ON relationship with its shop support. It atomically records
  the debit and ownership receipt. Retrying the same request ID for the same
  SKU returns the same receipt; another SKU is a conflict.
- The player still picks up and places the purchased entity through the
  ordinary physical action path. A host may gate stock pickup using the
  ownership view. These functions alone do not authorize raw Scene operations
  or protect an object from an editor changing/deleting it.

The Scene extension commit uses revision compare-and-set, so a stale trade
cannot overwrite another mutation. A concurrent caller may retry after
SCENE_BUSY or REVISION_CONFLICT using the same business ID. The codec validates
the saved receipt sequence, unique IDs, balance, catalog, fixed amounts and
stock ownership. It is a required extension. Archive validation is not
cryptographic authentication of untrusted saved files.

The host must save/commit the complete scene with its business receipt before
acknowledging a durable transaction; in-memory mutations alone do not survive
a process crash. If a verified world order was saved before the wage was
claimed, the next process can claim once. Do not persist a separate currency
file beside a potentially older world snapshot. This slice is one resident,
one stock instance per SKU, fixed wages/prices, and a bounded 10,000-receipt
history, not a multi-wallet market or profitability simulator.
