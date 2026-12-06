# Front LEDs on or off
```
led
led on|off
led night <hh:mm> <hh:mm>
led night off
```
`led off` switches every front LED the switch chip drives off: the port LEDs,
the SFP LEDs and the system LED. A power LED wired to the supply stays on. `led night 23:00 07:00` switches them off between those local times
every day; the times may cross midnight. Night hours follow the switch's clock,
so they wait until NTP has set it (see `ntp.md`); `led off` works without it.
`led` prints the settings and whether the LEDs are off now:
```
LEDs on
Night 23:00 07:00
Now dark
```
Both settings are kept by Save to flash. A firmware update lights the LEDs, so
the system LED shows its progress, and they stay lit until the restart.
While the LEDs are off, the reset button's feedback on the system LED does not
show either.

The LEDs are switched off by clearing their pin output enables
(`RTL837X_REG_LED_GLB_IO_EN`), which leaves the LED configuration as it was,
and switched on by writing back what the boot set.

## Web UI
The System tab has a Front LEDs card: LEDs on, Off at night with the two
times, and whether the LEDs are off now.
