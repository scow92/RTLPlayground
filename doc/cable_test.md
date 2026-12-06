# Cable test
```
port <n> cabletest
port <n> cabletest show
```
`port <n> cabletest` measures the cable on an RJ45 port: the link goes down for
a second, then each wire pair is tested. `port <n> cabletest show` prints
`Cable test running` until the result is there, then one line per pair:
```
Cable test port 3
Tested 2026-12-06 14:02:33
Pair A: ok
Pair B: open at 12.5 m
Pair C: short at 3.0 m
Pair D: short to another pair at 3.0 m
```
The `Tested` line is the switch's local time when the result came; it is left
out when NTP has not set the clock (see `ntp.md`). `impedance mismatch` is the
other fault reported. Distances are estimates. PoE stays on during the test. On an RTL8372, only the ports of its internal PHYs
can be tested.

A 10/100 device powered by PoE usually shows a short on pairs C and D at the
length of the cable: 802.3af/at requires it to accept power on either pair set,
and it does that by joining the two wires of each spare pair at its power input.
A device still sending on a data pair during the test can also make that pair
read short; a working link means it is not. The test cannot tell such readings
from real faults, so the web UI never shows them as OK (see below).

## Web UI
The Ports tab has a Cable diagnostics table with one row per RJ45 port: its
name, its link, the result of the link check, the result of the cable test,
the distance to the nearest fault and the date and time of the test. Clicking a
port opens four detail lines in the same columns: one per pair under Cable test
and Distance, and the link check's figures under Link check (link speed, the
fastest speed both ends support, receive errors in the last 10 s and since the
switch started). Under them, from the left edge, one line per finding says
what it means: each fault (pairs with the same result share a line), the PoE
pattern described below, a link slower than both ends support, and receive
errors in the last 10 s. Red marks a fault, amber a warning.

Check links interrupts nothing. For each linked port it reads `port <n> show`
and compares the link speed with the fastest speed both ends advertise; a link
that came up slower (Slower) usually has a bad pair. It also reads the receive
error counter (`rxB` in `/traffic.json`) twice, 10 s apart, and shows
Errors +n when it rose.

Test runs the cable test on one port and Test all ports on every enabled port
in turn; both ask first, because each link goes down during its test. Results
stay in the table while the page is open; on opening the page, the switch's
last result fills its row, with its time when the switch had one. The cable
verdict is OK, Fault (red) or Check (amber). Check is used only for C and D
shorts at the same distance on a port that powered a device over a 10 or 100
Mbit link just before the test: the pattern of a 10/100 PoE device, which is
still a fault when the cable is longer than that distance or the device does
not take PoE over those pairs. A gigabit device needs C and D, so on a faster
link they are a Fault, as they are on a port without PoE.
