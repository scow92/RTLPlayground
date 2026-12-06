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
The Ports tab has a Cable test table with one row per RJ45 port: its name, its
link, the result for each pair with the distance, and when it was tested. Test
runs one port and Test all ports runs every enabled port in turn; both ask
first, because each link goes down during its test. Results stay in the table
while the page is open; on opening the page, the switch's last result fills its
row. Pairs C and D joined at a powered device show as Joined (PoE). When a
port powers a device and a pair still shows a fault, its row offers Test with
PoE off, which asks first because the device restarts.
