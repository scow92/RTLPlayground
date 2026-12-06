#ifndef _LED_CTL_H_
#define _LED_CTL_H_

#include <stdint.h>

/*
 * Front LEDs on or off (`led on|off`), and off during night hours
 * (`led night <hh:mm> <hh:mm>`, local time from NTP). Dark means the LED
 * pins stop driving (RTL837X_REG_LED_GLB_IO_EN cleared): every port LED, the
 * SFP LEDs and the system LED go out, the switching itself is untouched.
 */
#define LED_NIGHT_NONE	0xffff	/* led_night_from: no night hours */

extern __xdata uint8_t led_off;		/* `led off` */
extern __xdata uint16_t led_night_from;	/* minutes after midnight */
extern __xdata uint16_t led_night_to;
extern __xdata uint8_t led_dark;	/* the LEDs are off right now */

/* Make the LEDs follow the settings now (after a command changed them). */
void led_update(void) __banked;
/* Called from the tick handler: re-checks the night hours every few seconds. */
void led_tick(void) __banked;
/* Light the LEDs for good, until the next restart: a firmware update shows
 * its progress on the system LED and restarts the switch when done. */
void led_light(void) __banked;
/* `led`: the settings and whether the LEDs are off now. */
void led_show(void) __banked;

#endif
