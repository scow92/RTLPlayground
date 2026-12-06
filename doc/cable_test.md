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

## Cable length while the link is up
`port <n> show` ends with a line like
```
Cable length: about 21 m, from signal loss
```
when the PHY has a figure: it works the length out from how much the signal
weakens along the cable, with nothing interrupted. These are the registers
Realtek's own driver for its 2.5G PHYs reads (`rtl8125_get_cp_len` in the GPL
r8125 driver): MMD 31 `0xa880`, metres in bits 7..0, on a 100M link, and
`0xacba`, metres in bits 9..2, on a 2.5G link. The line is left out on a link
at any other speed, on a port that is down and on a port without one of the
switch's own 2.5G PHYs (the ports with the cable test). The driver reads the
100M register on a 1G link too; that has not been checked against a cable
yet, so 1G shows nothing.

The figure is the length of standard solid cable that loses as much signal, so
lossier cable reads long. Checked on 2026-12-06: a run of about 4 m read 5 m at
2.5G; two cameras on Cat5e patch cable (thinner, stranded wire, which the
cabling standards allow 1.2 to 1.5 times the loss of solid cable) read 21 m and
59 m at 100M, where the cable test's echoes put their ends at 15.5 m and 40.4 m.
Copper-clad aluminium reads long in the same way.

### Cable type
```
port <n> cable [solid|patch24|patch26|<100-250>]
```
sets how much signal the port's cable loses, as a percentage of solid cable,
and the length is divided by it: `solid` 100 (the default), `patch24` 120 and
`patch26` 150, the factors the cabling standards (TIA-568) allow patch cords of
24 AWG and 26 AWG stranded wire, or a measured percentage. With a type set,
`port <n> show` gives both figures:
```
Cable length: about 39 m, from signal loss on 26 AWG patch cable (59 m as solid cable)
```
`port <n> cable` alone prints the setting (`Cable type: 26 AWG patch cable`). It
is refused on a port without the length from signal loss. The setting is part
of the startup configuration once saved; `solid` removes the line. The two
patch-cable readings above, corrected as 26 AWG, give 14 m and 39 m against
15.5 m and 40.4 m from the cable test. The cable test's own distances are not
changed: they come from the time an echo takes, not from the loss.

## Web UI
The Ports tab has a Cable diagnostics table with one row per RJ45 port: its
name, its link, the result of the link check, the result of the cable test,
the distance to the nearest fault and the date and time of the test. Clicking a
port opens five detail lines in the same columns: one per pair under Cable test
and Distance, and the link check's figures under Link check (link speed, the
fastest speed both ends support, the cable length from signal loss, receive
errors in the last 10 s and since the switch started). Under them, from the left edge, one line per finding says
what it means: each fault (pairs with the same result share a line), the PoE
pattern described below, a link slower than both ends support, and receive
errors in the last 10 s. Red marks a fault, amber a warning.

Check links interrupts nothing. For each linked port it reads `port <n> show`
and compares the link speed with the fastest speed both ends advertise; a link
that came up slower (Slower) usually has a bad pair, and it takes the cable
length from the same output (shown as ≈ n m, corrected for the cable type;
hovering over it explains where it comes from). The cable type is set in the
Cable column of Port configuration, with Apply, and kept by Save to flash; a
percentage set on the console shows there as Custom. It also reads the receive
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
