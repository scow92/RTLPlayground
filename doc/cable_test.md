# Cable test
```
port <n> cabletest
port <n> cabletest poeoff
port <n> cabletest show
```
`port <n> cabletest` measures the cable on an RJ45 port: the link goes down for
a second, then each wire pair is tested. `port <n> cabletest show` prints
`Cable test running` until the result is there, then one line per pair:
```
Cable test port 3
Pair A: ok
Pair B: open at 12.5 m
Pair C: short at 3.0 m
Pair D: short to another pair at 3.0 m
```
`impedance mismatch` is the other fault reported. Distances are estimates.

A 10/100 device powered by PoE shows a short on pairs C and D at the length
of the cable: it joins the two wires of each spare pair at its power input,
because 802.3af/at requires it to accept power on either pair set. The Ports
tab labels that case, when the port is powering a device, as joined at the
device. A device still sending on a data pair during the test can also make
that pair read short; a working link means it is not. On an RTL8372, only the
ports of its internal PHYs can be tested.

PoE stays on during `port <n> cabletest`. `port <n> cabletest poeoff` switches
the port's PoE off first, waits 3 s for the device to lose power, then tests.
PoE comes back on by itself 20 s after it went off (see `poe port <n> cycle`
in `poe.md`), so the device restarts. The result's first line reads
`Cable test port <n>, PoE off`. A port whose PoE is off, or that has none, is
refused: test it the usual way. The C and D join is copper inside the device,
so it still shows with PoE off.

## Web UI
The Ports tab has a Cable test card: pick a port, Run test, and the result
appears as a table once the switch has it, after a few seconds. It asks first,
because the link goes down during the test. When the port powers a device and
a pair shows a fault that the C and D join does not explain, it offers to test
again with PoE off. Picking a port shows the last result the switch kept for
it, so a result is not lost when the test cut the connection the page came
through.
