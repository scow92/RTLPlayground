# Power over Ethernet
On a board whose PCB source selects a PSE controller (`#define MACHINE_POE_CHIP`
in `machine/pcb/<PCB>__POE.c`), RTLPlayground loads the controller's firmware at
boot and switches every PoE port on. The firmware image comes from the board's
stock firmware, see `stock_fw/README.md`. `/information.json` then reports
`"poe": true`.

## Commands
```
poe show
poe port <n> on|off
poe port <n> cycle [<s>]
poe global on|off
poe load
```
`poe show` prints, per port, whether PoE is enabled, whether a device draws
power, its class, the voltage, the current and the power. `poe port` and
`poe global` switch one port or all of them; both are kept in the configuration
by Save to flash and applied at boot after the controller is up. `poe load`
loads the controller's firmware again, as at boot: every port loses power while
it runs and is switched on afterwards, whatever the configuration says. With the
21164-byte image of the RTL8238B it keeps the switch busy for about 11 s.

`poe port <n> cycle` restarts the device on a port: it switches the port off
and, after `<s>` seconds (1 to 120, default 5), on again. The switch turns the
port back on by itself, so the restart also completes when the device is the
access point the command came through. A port that is off is refused. A cycle
is not part of the configuration; `poe port <n> on|off`, `poe global` and
`poe load` cancel one that is pending.

## Web UI
The PoE tab, shown only when `/information.json` says `"poe": true`, lists the
same values as `poe show` with the total power drawn, a switch per port, All
ports on/off, Reload PSE firmware and a Power cycle button per port, which
runs `poe port <n> cycle`. Switching power off or cycling a port asks first;
a port being cycled shows Restarting. The
reload waits up to 30 s for the switch, where every other request gives up
after 10 s.

## API
`GET /poe.json` (session required) returns one entry per PoE port:
```
[{"port":1,"admin":1,"on":1,"class":4,"v":52,"ma":145,"cyc":0}, ...]
```
`admin` is 1 when PoE is enabled on the port, `on` when a device is powered,
`cyc` while `poe port <n> cycle` has the port off,
`v` is in volts and `ma` in milliamps; power is `v * ma / 1000` watts.
