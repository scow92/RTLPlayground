/*
 * test_led_ctl.c - rtl837x_led_ctl.c (`led on|off`, `led night`) compiled
 * unmodified against the register mock, a hand-moved clock and a stubbed
 * local time.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "rtl837x_common.h"
#include "rtl837x_regs.h"
#include "timer.h"
#include "ntp.h"
#include "led_ctl.h"
#include <test/support.h>
#include <test/hw_mock.h>

volatile uint32_t ticks;

static uint16_t local_now = NTP_NO_TIME;
uint16_t ntp_local_minutes(void) { return local_now; }

#define BOOT_IO_EN 0x77ffff00u	/* what leds_setup() left, from doc/howto_leds.md */

static void reset(void)
{
	hw_reset();
	hw_reg_set(RTL837X_REG_LED_GLB_IO_EN, BOOT_IO_EN);
	led_off = 0;
	led_night_from = LED_NIGHT_NONE;
	local_now = NTP_NO_TIME;
	led_update();		/* lit again if a test left them dark */
	ticks += 10 * SYS_TICK_HZ;
	out_reset();
}

static uint32_t io_en(void) { return hw_reg_get(RTL837X_REG_LED_GLB_IO_EN); }

static void t_off_on(void)
{
	printf("[test] led off clears the LED output enables, led on restores them\n");
	reset();
	led_off = 1; led_update();
	CHECK(io_en() == 0 && led_dark, "dark: every output enable cleared");
	led_update();
	CHECK(io_en() == 0, "a second update keeps them off");
	led_off = 0; led_update();
	CHECK(io_en() == BOOT_IO_EN && !led_dark, "lit: the value leds_setup() wrote is back");
}

static void t_night(void)
{
	printf("[test] night hours across midnight, from the local time\n");
	reset();
	led_night_from = 23 * 60; led_night_to = 7 * 60;
	local_now = 22 * 60 + 59; led_update();
	CHECK(!led_dark, "22:59 lit");
	local_now = 23 * 60; ticks += 6 * SYS_TICK_HZ; led_tick();
	CHECK(led_dark && io_en() == 0, "23:00 dark, picked up by the tick");
	local_now = 3 * 60; ticks += 6 * SYS_TICK_HZ; led_tick();
	CHECK(led_dark, "03:00 dark");
	local_now = 7 * 60; ticks += 6 * SYS_TICK_HZ; led_tick();
	CHECK(!led_dark && io_en() == BOOT_IO_EN, "07:00 lit again");
}

static void t_night_same_day(void)
{
	printf("[test] night hours within one day\n");
	reset();
	led_night_from = 9 * 60; led_night_to = 17 * 60 + 30;
	local_now = 12 * 60; led_update();
	CHECK(led_dark, "12:00 dark");
	local_now = 17 * 60 + 30; led_update();
	CHECK(!led_dark, "17:30 lit");
}

static void t_no_time(void)
{
	printf("[test] without the time, night hours leave the LEDs on\n");
	reset();
	led_night_from = 0; led_night_to = 23 * 60 + 59;
	led_update();
	CHECK(!led_dark, "no time: lit");
	led_off = 1; led_update();
	CHECK(led_dark, "led off works without the time");
}

static void t_tick_rate(void)
{
	printf("[test] the tick looks at the time every 5 s only\n");
	reset();
	led_night_from = 23 * 60; led_night_to = 7 * 60;
	local_now = 12 * 60;
	led_tick();			/* checks, sets the 5 s timer */
	local_now = 23 * 60;
	ticks += 4 * SYS_TICK_HZ; led_tick();
	CHECK(!led_dark, "not re-checked before 5 s");
	ticks += 1 * SYS_TICK_HZ; led_tick();
	CHECK(led_dark, "re-checked after 5 s");
}

static void t_light_for_update(void)
{
	printf("[test] a firmware update lights the LEDs and keeps them lit\n");
	reset();
	led_off = 1; led_update();
	led_light();
	CHECK(!led_dark && io_en() == BOOT_IO_EN, "lit for the update");
	led_update();
	CHECK(!led_dark, "a later update or tick no longer darkens them");
}

static void t_show(void)
{
	printf("[test] led prints the settings and the state\n");
	/* After t_light_for_update the LEDs are held lit; led_show only reads. */
	led_off = 0; led_night_from = 23 * 60 + 5; led_night_to = 6 * 60 + 30;
	local_now = 12 * 60; out_reset();
	led_show();
	out_buf[out_len] = 0;
	CHECK(!strcmp(out_buf, "LEDs on\nNight 23:05 06:30\nNow lit\n"), "three lines, times as hh:mm");
	local_now = NTP_NO_TIME; out_reset();
	led_show();
	out_buf[out_len] = 0;
	CHECK(strstr(out_buf, "Night 23:05 06:30, waiting for the time\n") != NULL, "says when the time is missing");
}

int main(void)
{
	printf("== rtl837x_led_ctl.c tests ==\n");
	t_off_on();
	t_night();
	t_night_same_day();
	t_no_time();
	t_tick_rate();
	t_light_for_update();
	t_show();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}
