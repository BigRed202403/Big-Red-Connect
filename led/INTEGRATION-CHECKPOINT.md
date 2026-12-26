# LED relay integration checkpoint — 2026-12-26

Status: sandbox deployed; production acceptance pending. The existing production Command Center is unchanged. This branch adds only the LED control disclosure/panel to the Command Center rendering path. It does not grant Bluetooth directly to the installed PWA.

## Verified baseline and architecture
- Production baseline: b3c7849ff6804d1ed2f676b1ac88351db73cf0b1.
- Reuse existing independent Bluefy controller and its encoder; prior physical text transmission was owner-confirmed.
- Existing Cloudflare sandbox now relays paired text and supported experimental artwork commands to the locally authorized, connected Bluetooth gateway. No new infrastructure or credentials.
- Existing direct controller and read-only diagnostics remain available.
- Sandbox control: https://bigred-led-gateway-sandbox.bigredtransportation.workers.dev/relay/message-control
- Sandbox gateway: https://bigred-led-gateway-sandbox.bigredtransportation.workers.dev/relay/message-gateway
- Sandbox version: 50f8ca3f-30b0-448b-bd7e-a3448eebea24; prior rollback version: fb0e6d47-7349-4805-b969-3df42f8d60c1.
- 24 simulated relay and route assertions passed; browser scripts and additive Command Center source syntax checked. No physical BLE transfer through the relay has been verified. Worker settings retained the existing LED relay binding.
- The gateway is currently limited to one verified connected sign at a time. It supports three known physical roles. Bluefy background operation, persistent playback, all-sign switching, and artwork need device acceptance. An acknowledgment means frames were submitted, not verified persistent playback.
- The final control UI uses an explicit check box to confirm each send (rather than an iframe prompt). No automatic replay of uncertain commands.

## Acceptance and release
Open the sandbox control on the Command Center device, and gateway in Bluefy on the Bluetooth-capable device. While parked, identify the physical sign, pair with temporary code, arm the gateway, submit a confirmed message, verify the displayed result, test switching signs, reconnect and persistence; then test supported artwork. Check whether foreground/background behavior supports the intended workflow. Do not merge or deploy the Command Center panel to production until physical acceptance and consolidated checks pass. The public repository does not contain private Bluetooth identifiers or the existing private Worker source. No changes to payment, rider, dispatch, reservations, or existing production infrastructure.
