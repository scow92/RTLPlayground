/*
 * test_cabletest.c - rtl837x_cabletest.c compiled unmodified against a mock
 * PHY that runs the Realtek cable test (RTCT) after a set number of polls,
 * then restores the port.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "rtl837x_common.h"
#include "rtl837x_sfr.h"
#include "rtl837x_cabletest.h"
#include "rtl837x_phy.h"
#include "phy.h"
#include "machine.h"
#include "timer.h"
#include "ntp.h"
#include <test/support.h>

volatile uint32_t ticks;
volatile uint16_t SFR_DATA_U16;
const struct machine machine = { .log_to_phys_port = {1, 2, 3, 4, 5, 6, 7, 8, 9} };
struct machine_runtime machine_detected = { .isRTL8373 = 1 };
struct phy_settings phy_settings;

/* --- mock PHY: one port's MMD31 registers and the RTCT SRAM ------------- */
static uint16_t fedcr = 0x1140, power, ctrl, sram_addr;
static int polls_left, started, mock_port = -1;
static uint16_t pair_flags[4], pair_len[4];
static uint16_t physr, len_100m, len_2g5;	/* link status and the link-up length registers */

void print_phys_port(uint8_t port) { write_char(machine.log_to_phys_port[port] + '0'); }
static uint32_t clock_now;		/* what ntp_time_now() returns; 0 = not synchronised */
uint32_t ntp_time_now(void) { return clock_now; }
void ntp_print_stamp(uint32_t t) { char b[32]; snprintf(b, sizeof b, "<stamp %u>", (unsigned)t); print_string(b); }

void itoa_short(uint16_t v) { char b[8]; snprintf(b, sizeof b, "%u", v); print_string(b); }

void phy_read(uint8_t phy_id, uint8_t dev_id, uint16_t reg)
{
	(void)dev_id;
	mock_port = phy_id;
	switch (reg) {
	case 0xa400: SFR_DATA_U16 = fedcr; break;
	case 0xa434: SFR_DATA_U16 = physr; break;
	case 0xa880: SFR_DATA_U16 = len_100m; break;
	case 0xacba: SFR_DATA_U16 = len_2g5; break;
	case 0xa610: SFR_DATA_U16 = power; break;
	case 0xa422:
		if (started && polls_left > 0 && --polls_left == 0)
			ctrl |= 0x8000;
		SFR_DATA_U16 = ctrl;
		break;
	case 0xa438: {
		int pair = ((sram_addr & 0xff) - 0x26) / 4;
		if ((sram_addr & 0xff) >= 0x28 && ((sram_addr & 0xff) - 0x28) % 4 == 0)
			SFR_DATA_U16 = pair_len[((sram_addr & 0xff) - 0x28) / 4];
		else
			SFR_DATA_U16 = pair_flags[pair];
		break;
	}
	default: SFR_DATA_U16 = 0;
	}
}

void phy_write(uint8_t phy_id, uint8_t dev_id, uint16_t reg, uint16_t val)
{
	(void)dev_id;
	mock_port = phy_id;
	switch (reg) {
	case 0xa400: fedcr = val; break;
	case 0xa422:
		ctrl = val;
		started = val == 0x00f1;
		if (started)
			polls_left = 3;	/* each start completes after 3 status reads */
		break;
	case 0xa436: sram_addr = val; break;
	}
}

/* RTCT raw length for metres: (len - 150) * 5 / 43 tenths of a metre */
static uint16_t raw_len(unsigned tenths) { return 150 + (tenths * 43 + 4) / 5; }

static void reset(void)
{
	fedcr = 0x1140; power = 0; ctrl = 0; started = 0; polls_left = 3;
	pair_flags[0] = 0x60; pair_len[0] = 0;		/* done, ok */
	pair_flags[1] = 0x60; pair_len[1] = 0;
	pair_flags[2] = 0x50; pair_len[2] = raw_len(155);	/* done, short at 15.5 m */
	pair_flags[3] = 0x50; pair_len[3] = raw_len(152);
	phy_settings.port = 3;				/* front port 4 */
	clock_now = 0;
	ticks += 100 * SYS_TICK_HZ;
	out_reset();
}

static void run_ticks(unsigned n)
{
	while (n--) {
		ticks++;
		cabletest_tick();
	}
}

static void t_plain(void)
{
	printf("[test] a plain test silences the port, measures and restores it\n");
	reset();
	cabletest_run();
	CHECK(strstr(out_buf, "Cable test started\n") != NULL, "started");
	CHECK(fedcr == 0x0940, "PHY powered down to silence the partner");
	run_ticks(SYS_TICK_HZ - 1);
	CHECK(!started, "not measuring during the 1 s silence");
	out_reset();
	run_ticks(2 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Cable test port 4\nPair A: ok\nPair B: ok\nPair C: short at 15.5 m\nPair D: short at 15.2 m\n") != NULL,
	      "result printed");
	out_reset();
	cabletest_show();
	CHECK(strstr(out_buf, "Cable test port 4\nPair A: ok\n") != NULL, "show repeats it, no time without NTP");
}

static void t_time(void)
{
	printf("[test] with the time known, the result says when it was taken\n");
	reset();
	clock_now = 1765000000;
	cabletest_run();
	run_ticks(3 * SYS_TICK_HZ);
	clock_now += 600;
	out_reset();
	cabletest_show();
	CHECK(strstr(out_buf, "Cable test port 4\nTested <stamp 1765000000>\nPair A: ok\n") != NULL,
	      "the time of the result, not of the show");
	CHECK(fedcr == (0x1140 | 0x0200), "the PHY's own setting is back, autonegotiation restarted");
}

static void t_busy(void)
{
	printf("[test] a second start while one runs is refused\n");
	reset();
	cabletest_run();
	out_reset();
	cabletest_run();
	CHECK(strstr(out_buf, "Cable test running on port 4\n") != NULL, "refused");
	out_reset();
	cabletest_show();
	CHECK(strstr(out_buf, "Cable test running\n") != NULL, "show says it is running");
	run_ticks(10 * SYS_TICK_HZ);
}

/* PHYSR: link up (bit 2) at a speed, as SW-A's PHYs reported it */
#define PHYSR_UP_100M	0x30dc
#define PHYSR_UP_1G	0x30ec
#define PHYSR_UP_2G5	0x3adc
#define PHYSR_UP_10M	0x30cc

static void t_link_length(void)
{
	printf("[test] the link-up length comes from the register for the link's speed\n");
	len_100m = 0x053b;	/* SW-A port 3, 100M: 59 m */
	len_2g5 = 0x1414;	/* SW-A port 1, 2.5G: 5 m */
	machine_detected.isRTL8373 = 1;

	physr = PHYSR_UP_100M;
	CHECK(cable_link_length(2) == 59, "100M: the low byte of 0xa880");
	out_reset();
	cable_length_show(2);
	CHECK(strcmp(out_buf, "Cable length: about 59 m, from signal loss\n") == 0, "port show prints it");

	physr = PHYSR_UP_2G5;
	CHECK(cable_link_length(0) == 5, "2.5G: bits 9..2 of 0xacba");

	physr = PHYSR_UP_1G;
	CHECK(cable_link_length(0) == 0, "1G: not checked against a cable yet, none");
	physr = PHYSR_UP_10M;
	CHECK(cable_link_length(0) == 0, "10M: none");
	physr = PHYSR_UP_100M & ~0x0004;
	CHECK(cable_link_length(0) == 0, "link down: none");
	out_reset();
	cable_length_show(0);
	CHECK(out_len == 0, "port show prints nothing without one");

	physr = PHYSR_UP_100M;
	machine_detected.isRTL8373 = 0;
	CHECK(cable_link_length(0) == 0, "RTL8372 port 1: not one of the switch's own 2.5G PHYs");
	CHECK(cable_link_length(4) == 59, "RTL8372 port 5: its RTL8224");
	machine_detected.isRTL8373 = 1;
}

static void t_cable_type(void)
{
	printf("[test] the cable type corrects the length from signal loss\n");
	machine_detected.isRTL8373 = 1;
	physr = PHYSR_UP_100M;
	len_100m = 0x053b;	/* 59 m as solid cable */

	CHECK(cable_type_get(2) == CABLE_SOLID, "solid by default");
	out_reset();
	cable_length_show(2);
	CHECK(strcmp(out_buf, "Cable length: about 59 m, from signal loss\n") == 0, "solid: as measured");

	CHECK(cable_type_set(2, CABLE_PATCH26) == CABLE_TYPE_OK, "26 AWG patch cable set");
	CHECK(cable_type_get(2) == 150, "read back as 150 %");
	out_reset();
	cable_length_show(2);
	CHECK(strcmp(out_buf, "Cable length: about 39 m, from signal loss on 26 AWG patch cable (59 m as solid cable)\n") == 0,
	      "59 m / 1.5 = 39 m, with the uncorrected figure");
	out_reset();
	cable_type_show(2);
	CHECK(strcmp(out_buf, "Cable type: 26 AWG patch cable\n") == 0, "type shown by name");

	CHECK(cable_type_set(2, CABLE_PATCH24) == CABLE_TYPE_OK, "24 AWG");
	out_reset();
	cable_length_show(2);
	CHECK(strstr(out_buf, "about 49 m, from signal loss on 24 AWG patch cable") != NULL, "59 m / 1.2 = 49 m, rounded");

	CHECK(cable_type_set(2, 145) == CABLE_TYPE_OK, "a custom loss");
	out_reset();
	cable_type_show(2);
	CHECK(strcmp(out_buf, "Cable type: cable losing 145% of solid cable\n") == 0, "custom shown as a percentage");
	out_reset();
	cable_length_show(2);
	CHECK(strstr(out_buf, "about 41 m, from signal loss on cable losing 145% of solid cable") != NULL, "59 m / 1.45 = 41 m");

	CHECK(cable_type_set(2, 99) == CABLE_TYPE_BAD && cable_type_set(2, 251) == CABLE_TYPE_BAD, "out of range refused");
	CHECK(cable_type_get(2) == 145, "a refused value leaves the setting");
	CHECK(cable_type_get(3) == CABLE_SOLID, "other ports untouched");

	len_100m = 0x00ff;	/* the most the register holds */
	CHECK(cable_type_set(2, CABLE_LOSS_MIN) == CABLE_TYPE_OK, "back to solid");
	CHECK(cable_type_get(2) == CABLE_SOLID, "solid again");
	cable_type_set(2, CABLE_LOSS_MAX);
	out_reset();
	cable_length_show(2);
	CHECK(strstr(out_buf, "about 102 m,") != NULL, "255 m / 2.5 = 102 m: no overflow");
	cable_type_set(2, CABLE_SOLID);

	machine_detected.isRTL8373 = 0;
	CHECK(cable_type_set(0, CABLE_PATCH26) == CABLE_TYPE_NO_PHY, "RTL8372 port 1: refused, no length there");
	CHECK(cable_type_get(0) == 0, "and reported as having no type");
	machine_detected.isRTL8373 = 1;
}

int main(void)
{
	printf("== rtl837x_cabletest.c tests ==\n");
	t_plain();
	t_time();
	t_busy();
	t_link_length();
	t_cable_type();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}
