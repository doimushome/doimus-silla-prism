# doimus-silla-prism

Doimus plugin for the **Silla Prism** EV charger using its native **MQTT** protocol — local push updates through your own MQTT broker.

## Setup

1. Have an MQTT broker on your LAN (e.g. Mosquitto) — the same one you can point the Prism at.
2. In the Silla app, enable the Prism's **MQTT** connection and set the broker URL; note the **base topic** (default `prism`).
3. Install the plugin in Doimus and open its settings.
4. Enter the MQTT broker URL (e.g. `mqtt://192.168.1.10:1883`), optional username/password, and the base topic. Save and run the connection test.
5. The charger appears as an **EV Charger** (`car_charger`) device; retained status topics fill the values immediately and later changes arrive as MQTT messages.

## Config

| Field | Required | Description |
|---|---|---|
| MQTT broker URL | yes | URL of the MQTT broker the Prism uses (same broker set in the Silla app). |
| MQTT username / password | no | Optional broker credentials (advanced). Password is stored encrypted on the hub and used only for the broker connection. |
| Base topic | no | Topic prefix configured in the Silla app (default `prism`). |
| Name | no | Device name (default `Silla Prism`). |

## Devices

The charger is registered as a `car_charger` device (single-cable port 1):

| Capability / state | Description |
|---|---|
| `on` (toggle) | **Charging** switch: on sets mode Normal (`set_mode` 2), off sets mode Pause (`set_mode` 3). |
| `max_current` (stepper) | User-set maximum current (`user_amp`, 6–32 A, via `set_current_user`). |
| `charge_mode` (segment) | Charging mode: Solar (`set_mode` 1), Normal (2), Paused (3). A load-balancing pause (mode 7) is reported without a selectable option. |
| `connector_status` | `idle`, `waiting_for_ev`, `charging`, `paused`, `offline`, `unknown`. |
| `charging` / `outlet_in_use` | Port state flags. |
| `power` / `current` / `voltage` | Charging power (W), line current (A; the protocol sends milliamps) and line voltage (V). |
| `session_energy_wh` / `session_time_s` | Current session energy and elapsed time. |
| `lifetime_energy_kwh` | Lifetime energy delivered (`wh_total`). |
| `max_current` / `min_current` / `max_current_limit` | User current limit and its bounds (6–32 A). |
| `grid_power` / `solar_power` / `house_power` | Meter/Powerwall flows from `energy_data` when reported. |
| `temperature` | Core temperature (°C). |
| `error` / `error_code` | Port error flag and the raw error code (`error`). |
| `firmware_version` | Firmware version from the `hello` announcement (sent when Prism reconnects). |

## Notes and limitations

- **Local MQTT only:** the Prism connects to your MQTT broker and publishes there; the plugin subscribes to `<base>/#` and publishes commands to `<base>/1/command/...`. No Silla cloud account is involved.
- **Push updates:** Prism publishes a topic only when a value changes; status topics are retained so a fresh subscriber receives the current snapshot. The `hello` announcement (firmware/serial) is not retained, so `firmware_version` appears at the next reconnect.
- **Single-cable Prism:** only port 1 is exposed; Prism DUO's second cable is not covered yet.
- **Charging toggle:** on sets mode Normal (not the previously used Solar mode); use the **Charging mode** selector to pick Solar.
- **Load-balancing pause:** mode 7 is read-only and shows as `paused` in the status; it cannot be selected.
- **Not affiliated with Silla.** This is an independent Doimus plugin.

## References

Protocol references consulted (independent implementation, no upstream code included):

- [Home Assistant silla_prism integration](https://github.com/home-assistant/core/tree/dev/homeassistant/components/silla_prism)
- [pysillaprism](https://github.com/ebaschiera/pysillaprism)

## Tests

```bash
npm test
```

## License

MIT — see [LICENSE.md](./LICENSE.md). Protocol references are credited in [NOTICE](./NOTICE).
