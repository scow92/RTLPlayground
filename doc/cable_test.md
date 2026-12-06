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
Pair A: ok at 12.4 m
Pair B: open at 12.5 m
Pair C: short at 3.0 m
Pair D: short to another pair at 3.0 m
Linked at 100M before the test
```
The `Tested` line is the switch's local time when the result came; it is left
out when NTP has not set the clock (see `ntp.md`). The last line is the port's
link just before the test (10M, 100M, 1G or 2.5G), or `No link before the
test`. `impedance mismatch` is the
other fault reported. Distances are estimates. A good pair has no fault to
measure to; its distance is where the PHY read the far end, and is left out
when it read none. It can read short: on a 4 m patch cable two pairs read
4.4 m and two 0.9 to 1.0 m, at a joint on the way.

The test cannot tell a fault within about 3 m of the switch from the switch's
own socket. With nothing plugged in, five ports read open at 0.5 m on some
pairs and shorts or impedance mismatches at 0.5 to 2.9 m on the others, which
cannot be real. The web UI shows a port with no link and every pair a fault
within 3.5 m as No cable (grey) rather than Fault, with a line saying that a
cable shorter than 3.5 m reads the same; a cable unplugged at its far end
still shows its open at its length. An empty socket reading 0.5 m rather than
0 suggests distances may read about 0.5 m long. PoE stays on during the test. On an RTL8372, only the ports of its internal PHYs
can be tested.

### A device still sending
The port is powered down for a second before the test so that a linked
partner stops sending, which would make every pair read short to another pair.
With its link gone the partner still sends link pulses while it tries to get
it back, and the test can read the pair it sends on as a short at the device.
On a 100M camera at about 40 m, twelve tests in a row each read exactly one of
A and B short, at 40.7 m or 42.4 m, and the other OK: B in nine, A in three,
as the camera moved its transmitter between the two pairs (automatic MDI/MDI-X).
C and D read 39.9 and 40.4 m every time. The PHY's status word was `0x50`
(done, short) on the shorted pair and `0x60` (done, ok) on the other, with the
busy flag (`0x01`) never set, so the PHY gives no sign of it. A pair the link
ran on just before the test cannot be open or short, which is why the result
says how the port was linked; the web UI uses it (see below).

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
weakens along the cable, with nothing interrupted. This is the register
Realtek's own driver for its 2.5G PHYs reads on a 100M link
(`rtl8125_get_cp_len` in the GPL r8125 driver): MMD 31 `0xa880`, metres in
bits 7..0. For a 2.5G link the driver reads bits 9..2 of `0xacba`, but on this
switch that register held `0x1414` on two 2.5G links of different lengths and
`0x1400` on 100M links: a setting, not a length, so 2.5G shows nothing. The
line is left out on a link at any other speed, on a port that is down and on a port without one of the
switch's own 2.5G PHYs (the ports with the cable test). The driver reads the
100M register on a 1G link too; that has not been checked against a cable
yet, so 1G shows nothing.

The figure is the length of standard solid cable that loses as much signal, so
lossier cable reads long. Checked on 2026-12-06: two cameras on Cat5e patch cable (thinner, stranded wire, which the
cabling standards allow 1.2 to 1.5 times the loss of solid cable) read 21 m and
59 m at 100M, where the cable test's echoes put their ends at 15.5 m and 40.4 m.
Copper-clad aluminium reads long in the same way.

### Cable type
```
port <n> cable <category> <awg> <conductor>
port <n> cable <50-250>
port <n> cable none
port <n> cable
```
The length from signal loss is calibrated for standard solid cable. The cable
type says what the port's cable is, and the switch divides the length by how
much more (or less) signal that cable loses than 24 AWG solid copper:

- category: `cat5`, `cat5e`, `cat6`, `cat6a`, `cat7` or `cat8`. It is kept and
  shown, but does not change the figure: the wire does.
- wire size: `22`, `23`, `24`, `26` or `28` AWG. At these frequencies the loss
  goes with 1 / wire diameter: 22 AWG 0.79, 23 AWG 0.89, 24 AWG 1.00, 26 AWG
  1.26, 28 AWG 1.59. The 23 AWG figure matches the gap between the cabling
  standard's Cat6 and Cat5e loss limits (19.8 and 22.0 dB per 100 m at 100 MHz).
- conductor: `solid` copper, `stranded` copper (patch cable, 1.2 times),
  `cca` (solid copper-clad aluminium) or `cca-stranded`. Stranded 24 AWG then
  comes to 1.2 and stranded 26 AWG to 1.51, the patch cord allowances of the
  cabling standards (1.2 and 1.5). CCA is not allowed by the standards and has
  no standard figure: it lies between copper and aluminium (about 1.28 at these
  frequencies), and 1.2 is an estimate.

`port 3 cable cat5e 26 stranded` gives
```
Cable length: about 39 m, from signal loss on Cat5e 26 AWG stranded copper (59 m as 24 AWG solid copper)
```
A number instead sets the loss in % of 24 AWG solid copper directly, e.g. for
a cable measured against a known length; `none` clears the type, and
`port <n> cable` alone prints it:
```
Cable type: Cat5e 26 AWG stranded copper, 151% of the loss of 24 AWG solid copper
```
It is refused on a port without the length from signal loss, and becomes part
of the startup configuration once saved. The two patch-cable readings above,
as Cat5e 26 AWG stranded, give 14 m and 39 m against 15.5 m and 40.4 m from the
cable test. The cable test's own distances are not changed: they come from the
time an echo takes, not from the loss.

## Web UI
The Ports tab has a Cable diagnostics table with one row per RJ45 port: its
name, its link, the result of the link check, the result of the cable test,
the distance to the nearest fault and the date and time of the test. Clicking a
port opens four detail lines in the same columns: one per pair under Cable test
and Distance (≈ on a good pair, the far end as read; hovering explains it), and
the link check's figures under Link check: the faster speed both ends support,
only when the link came up slower (its own speed is in the Link column), the
cable length from signal loss when there is one, and receive errors in the last
10 s and since the switch started. With every pair good, the port's Distance is
where most pairs agree, marked ≈: the largest group of pairs within the pair
allowance of each other, the longest of it; a tie goes to the longer group, and
it is — when no two pairs agree. A good pair now and then reads far off: a 6 m
cable read 3.8, 84.2, 6.3 and 3.3 m, which gives 3.8 m, where the longest pair
would give 84 m. A pair's result is shortened to fit its column
(Cross short, Mismatch), in full on hover.

A result pill that is not OK and has something to explain is marked ⓘ;
clicking it opens a popup with one line per finding for the port: each fault
(pairs with the same result share a line), the PoE pattern described below, a
cable with nothing at its far end, a link slower than both ends support,
receive errors in the last 10 s, and a length from signal loss more than 15%
off the far end the cable test found. Red marks a fault, amber a warning.

The cable test finds a cable's far end in two cases: every pair open at the
same place on a port with no link (shown as Disconnected, grey, not a fault:
the cable is whole up to there; its Distance is the pairs' average), and the
C and D pattern of a 10/100 PoE device. When the length from signal loss is
more than 15% off that far end, the popup says so, naming the port's cable
type when one is set (it is then probably the wrong type). When none is set,
the cable type dialog also opens by itself once a test or Check links has
finished (once per disagreement, only when nothing else runs and no other
dialog is open; Test all ports prompts at the end). It says what disagrees,
preselects the cable type whose loss comes closest (copper first, CCA only
when no copper type is within 10%) and shows the length it gives; Match
exactly sets the loss that makes them agree instead (`port <n> cable
<percent>`, shown as Custom). The popup's Set cable type opens the same
dialog. Saving a cable type, from there or from Port configuration, corrects
the length shown at once, without a new check; Save to flash keeps it.

Check links interrupts nothing. For each linked port it reads `port <n> show`
and compares the link speed with the fastest speed both ends advertise; a link
that came up slower (Slower) usually has a bad pair, and it takes the cable
length from the same output (shown as ≈ n m, corrected for the cable type;
hovering over it explains where it comes from). The cable type is set from
the Cable column of Port configuration: its button opens a dialog with the
category, wire size and conductor, shows the factor they give, and sends the
setting on Save (Clear removes it); Save to flash keeps it. A percentage set
on the console shows there as Custom. It also reads the receive
error counter (`rxB` in `/traffic.json`) twice, 10 s apart, and shows
Errors +n when it rose.

Test runs the cable test on one port and Test all ports on every enabled port
in turn; both ask first, because each link goes down during its test. Results
stay in the table while the page is open; on opening the page, the switch's
last result fills its row, with its time when the switch had one. The cable
verdict is OK, Fault (red), Check (amber), Disconnected or No cable (both
grey). Check is used only for C and D
shorts at the same distance on a port that powered a device over a 10 or 100
Mbit link just before the test: the pattern of a 10/100 PoE device, which is
still a fault when the cable is longer than that distance or the device does
not take PoE over those pairs. A gigabit device needs C and D, so on a faster
link they are a Fault, as they are on a port without PoE. A pair the link ran
on just before the test (A and B at 10 or 100 Mbit, all four faster) that
reads open or short is Check too, with a note: a working link rules that out,
and the device keeps sending link pulses on A or B while the port is silenced
(see "A device still sending"). The link comes from the result's last line, so
this works for a result the page loads as well as for one it runs; with older
firmware, which does not print it, only for a test run from the page. For a
loaded result, whether PoE powered a device is taken from the port as it is
now. An impedance mismatch on such a pair is Check too when it is at the
cable's far end: within the pair allowance below of where the test found the
far end (a disconnected cable, or C and D at a 10/100 PoE device), else of
another pair's fault. The device's socket does not look like a cable while it
waits for its link: a 100M PoE device at about 26 m read A and B as mismatched
at 26.3 and 26.8 m, next to C and D short at 25.0 and 25.4 m, in two tests
hours apart. A mismatch partway along the cable, or one with only good pairs
to compare with (their distances are too loose), stays a Fault. "The same distance" allows
for pairs reading different lengths, as they are twisted at different rates
and so hold different lengths of copper: within 2 m, or 5% of the distance
when that is more (the cabling standards allow pairs to differ by up to 45 ns
per 100 m, about 9 m).
