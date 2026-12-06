/*
 * Front LEDs on or off, and off during night hours (see led_ctl.h).
 *
 * Switching the LEDs off clears the LED pin output enables, which every
 * LED shares, and keeps what leds_setup() had set to restore it. The LED
 * configuration itself (modes, sets, muxes) is never touched, so the LEDs come
 * back showing exactly what they showed before.
 *
 * The night hours need the time: before NTP has synchronised, only
 * `led off` switches the LEDs off.
 */
#pragma codeseg BANK4
#pragma constseg BANK4

#include <stdint.h>
#include "rtl837x_common.h"
#include "rtl837x_regs.h"
#include "timer.h"
#include "ntp.h"
#include "led_ctl.h"

extern __xdata uint8_t sfr_data[4];

#define LED_CHECK_TICKS	(5 * SYS_TICK_HZ)

__xdata uint8_t led_off;
__xdata uint16_t led_night_from = LED_NIGHT_NONE;
__xdata uint16_t led_night_to;
__xdata uint8_t led_dark;
static __xdata uint8_t led_held;
static __xdata uint8_t led_saved[4];
static __xdata struct timer led_timer;

static void led_outputs(uint8_t dark)
{
	__xdata uint8_t i;

	if (dark == led_dark)
		return;
	if (dark) {
		reg_read_m(RTL837X_REG_LED_GLB_IO_EN);
		for (i = 0; i < 4; i++) {
			led_saved[i] = sfr_data[i];
			sfr_data[i] = 0;
		}
	} else {
		for (i = 0; i < 4; i++)
			sfr_data[i] = led_saved[i];
	}
	reg_write_m(RTL837X_REG_LED_GLB_IO_EN);
	led_dark = dark;
}

static uint8_t led_night_now(void)
{
	__xdata uint16_t now;

	if (led_night_from == LED_NIGHT_NONE)
		return 0;
	now = ntp_local_minutes();
	if (now == NTP_NO_TIME)
		return 0;
	if (led_night_from < led_night_to)
		return now >= led_night_from && now < led_night_to;
	return now >= led_night_from || now < led_night_to;	/* past midnight */
}

void led_update(void) __banked
{
	if (!led_held)
		led_outputs(led_off || led_night_now());
}

void led_tick(void) __banked
{
	if (led_night_from == LED_NIGHT_NONE || !timer_expired(&led_timer))
		return;
	timer_set(&led_timer, LED_CHECK_TICKS);
	led_update();
}

void led_light(void) __banked
{
	led_outputs(0);
	led_held = 1;
}

static void led_print_time(uint16_t m)
{
	__xdata uint8_t v = m / 60;

	write_char('0' + v / 10);
	write_char('0' + v % 10);
	write_char(':');
	v = m % 60;
	write_char('0' + v / 10);
	write_char('0' + v % 10);
}

void led_show(void) __banked
{
	print_string(led_off ? "LEDs off\n" : "LEDs on\n");
	if (led_night_from == LED_NIGHT_NONE) {
		print_string("Night off\n");
	} else {
		print_string("Night ");
		led_print_time(led_night_from);
		write_char(' ');
		led_print_time(led_night_to);
		if (ntp_local_minutes() == NTP_NO_TIME)
			print_string(", waiting for the time");
		write_char('\n');
	}
	print_string(led_dark ? "Now dark\n" : "Now lit\n");
}
