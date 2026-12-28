# Front display mode checkpoint — 2026-12-28 UTC

Dan reported that front scroll up, scroll down and static display showed very tiny, incorrectly rendered text, possibly moving. The deployed sandbox matched branch `release/command-center-led-availability` at `96d91394d064f54b9386a9978a02a2db5e2a5d97` exactly. The old front static rendering squeezed a representative 40-character message into just two lit rows of its 16 × 96 display.

## Scope and remedy

- Source commit `be56a02ab2d9c0989895e67d600787a9d68e596b`, blob `8874cad7c8fe21e5252dc3387144d16df2a34cca`, changes `led-controller/index.html` only. Front modes 1/4/5 now render sign-sized, readable colored pages through the existing graphic encoder. Static single-page is an image; multiple stationary pages alternate. Vertical modes encode directional transitions, including a single-page in/out transition. Longer words are broken rather than shrunk into unreadable lettering. The built-in phone number remains intact on one page. More than 32 frames is a clear error, not silent truncation.
- Front Apply mode only now prepares a fresh preview for fixed-width modes; explicit user confirmation and Send are required before changing the physical sign. Existing picture, horizontal scroll, rear presets and small-rear artwork paths are unchanged. No role mapping, timing controls, BLE transport, relay, security, dispatch, payment or production changes.
- Optional native Canvas and controller VM smoke script added at commit `06c3001b5ec473e1fbe43fe9de0850051da4713d`. 27 checks passed, including reproduction of 2-row original rendering, 14-row sample rendering in all three modes, custom/colored/long-word and pickup messages, preset paths, directional packet distinction, overlength rejection and existing picture, rear and horizontal payload comparisons. Node native Canvas test, not a physical BLE test; do not claim the prior 708-test suite was rerun.

## Verified isolated sandbox

- Worker `bigred-led-gateway-sandbox`, v33 `dab7011e-42bc-4a97-a543-1581103ad64b`, deployment `05bd30f8-90cf-43a0-92c4-5f37c6a30cc7`, 100% traffic. Version bindings and runtime exactly matched v32; only the embedded direct-controller HTML was replaced, and the deployed worker source and actual HTTPS response matched the candidate.
- Roll back to v32 `c8347516-8340-45c0-a31b-7f75800de780` if hardware testing warrants. Prior deployment `f2545ffa-88ae-4402-b2a5-90784cecab2e`. Do not deploy production until physical acceptance.
- Park, refresh https://bigred-led-gateway-sandbox.bigredtransportation.workers.dev/command-center-test/led in Bluefy, connect verified Front, choose mode, Preview message, confirm and Send. Verify text size and direction on sign, persistence after disconnect, then test remaining signs. Front hardware rendering and persistence remain unverified.
