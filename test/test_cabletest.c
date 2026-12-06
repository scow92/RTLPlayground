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

	reset();
	pair_len[0] = raw_len(44);	/* the far end, read on a good pair */
	cabletest_run();
	out_reset();
	run_ticks(3 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Pair A: ok at 4.4 m\nPair B: ok\n") != NULL,
	      "a good pair gives the far end when the PHY read one");
}

static void t_link_before(void)
{
	printf("[test] the result says how the port was linked before the test\n");
	reset();
	physr = 0;
	cabletest_run();
	run_ticks(3 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Pair D: short at 15.2 m\nNo link before the test\n") != NULL,
	      "no link: said after the pairs");
	reset();
	physr = 0x30dc;		/* up, 100M, as the switch read it */
	cabletest_run();
	physr = 0;			/* down during the test */
	run_ticks(3 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Pair D: short at 15.2 m\nLinked at 100M before the test\n") != NULL,
	      "100M: the speed read before the port was silenced");
	out_reset();
	cabletest_show();
	CHECK(strstr(out_buf, "Linked at 100M before the test\n") != NULL, "show repeats it");
	reset();
	physr = 0x3adc;		/* up, 2.5G, as the switch read it */
	cabletest_run();
	run_ticks(3 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Linked at 2.5G before the test\n") != NULL, "2.5G");
	physr = 0;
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

/* PHYSR: link up (bit 2) at a speed, as the switch's PHYs reported it */
#define PHYSR_UP_100M	0x30dc
#define PHYSR_UP_1G	0x30ec
#define PHYSR_UP_2G5	0x3adc
#define PHYSR_UP_10M	0x30cc

static void t_link_length(void)
{
	printf("[test] the link-up length comes from the register for the link's speed\n");
	len_100m = 0x053b;	/* a 100M link: 59 m */
	len_2g5 = 0x1414;	/* what two 2.5G links of different lengths both read */
	machine_detected.isRTL8373 = 1;

	physr = PHYSR_UP_100M;
	CHECK(cable_link_length(2) == 59, "100M: the low byte of 0xa880");
	out_reset();
	cable_length_show(2);
	CHECK(strcmp(out_buf, "Cable length: about 59 m, from signal loss\n") == 0, "port show prints it");

	physr = PHYSR_UP_2G5;
	CHECK(cable_link_length(0) == 0, "2.5G: none, 0xacba is not a length here");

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

/* Categories, wire sizes and conductors as cable_type_set() numbers them */
enum { CAT5, CAT5E, CAT6, CAT6A, CAT7, CAT8 };
enum { AWG22, AWG23, AWG24, AWG26, AWG28 };
enum { SOLID, STRANDED, CCA, CCA_STRANDED };

static void t_cable_type(void)
{
	printf("[test] the cable type corrects the length from signal loss\n");
	machine_detected.isRTL8373 = 1;
	physr = PHYSR_UP_100M;
	len_100m = 0x053b;	/* 59 m as 24 AWG solid copper */

	CHECK(cable_type_get(2) == CABLE_LOSS_REF && cable_type_code(2) == CABLE_NONE, "not set by default");
	out_reset();
	cable_type_show(2);
	CHECK(strcmp(out_buf, "Cable type: not set, counted as 24 AWG solid copper\n") == 0, "shown as not set");
	out_reset();
	cable_length_show(2);
	CHECK(strcmp(out_buf, "Cable length: about 59 m, from signal loss\n") == 0, "not set: as measured");

	/* the loss of each wire size and conductor */
	static const struct { uint8_t gauge, build, loss; const char *what; } L[] = {
		{AWG22, SOLID, 79, "22 AWG solid copper: 0.511/0.644 mm"},
		{AWG23, SOLID, 89, "23 AWG solid copper: 0.511/0.573 mm (Cat6 vs Cat5e limit 19.8/22.0 dB)"},
		{AWG24, SOLID, 100, "24 AWG solid copper: the reference"},
		{AWG26, SOLID, 126, "26 AWG solid copper: 0.511/0.405 mm"},
		{AWG28, SOLID, 159, "28 AWG solid copper: 0.511/0.321 mm"},
		{AWG24, STRANDED, 120, "24 AWG stranded: the standard's 1.2"},
		{AWG26, STRANDED, 151, "26 AWG stranded: the standard's 1.5"},
		{AWG28, STRANDED, 191, "28 AWG stranded"},
		{AWG24, CCA, 120, "24 AWG solid CCA: 1.2 estimated"},
		{AWG28, CCA_STRANDED, 229, "28 AWG stranded CCA: the most, within 250"},
	};
	for (unsigned k = 0; k < sizeof L / sizeof L[0]; k++) {
		cable_type_set(2, CABLE_TYPE(CAT5E, L[k].gauge, L[k].build), 0);
		CHECK(cable_type_get(2) == L[k].loss, L[k].what);
	}

	CHECK(cable_type_set(2, CABLE_TYPE(CAT5E, AWG26, STRANDED), 0) == CABLE_TYPE_OK, "Cat5e 26 AWG stranded set");
	CHECK(cable_type_code(2) == CABLE_TYPE(CAT5E, AWG26, STRANDED), "the type is kept");
	out_reset();
	cable_type_show(2);
	CHECK(strcmp(out_buf, "Cable type: Cat5e 26 AWG stranded copper, 151% of the loss of 24 AWG solid copper\n") == 0,
	      "type shown with its loss");
	out_reset();
	cable_length_show(2);
	CHECK(strcmp(out_buf, "Cable length: about 39 m, from signal loss on Cat5e 26 AWG stranded copper (59 m as 24 AWG solid copper)\n") == 0,
	      "59 m / 1.51 = 39 m, with the uncorrected figure");

	cable_type_set(2, CABLE_TYPE(CAT6, AWG23, SOLID), 0);
	out_reset();
	cable_length_show(2);
	CHECK(strstr(out_buf, "about 66 m, from signal loss on Cat6 23 AWG solid copper") != NULL, "23 AWG loses less: 59 m / 0.89 = 66 m");
	cable_type_set(2, CABLE_TYPE(CAT8, AWG22, CCA_STRANDED), 0);
	out_reset();
	cable_type_show(2);
	CHECK(strstr(out_buf, "Cat8 22 AWG stranded CCA") != NULL, "last category and conductor named");

	CHECK(cable_type_set(2, CABLE_NONE, 145) == CABLE_TYPE_OK, "a loss set directly");
	CHECK(cable_type_code(2) == CABLE_NONE && cable_type_get(2) == 145, "no type, 145 %");
	out_reset();
	cable_type_show(2);
	CHECK(strcmp(out_buf, "Cable type: cable losing 145% of 24 AWG solid copper\n") == 0, "shown as a percentage");
	out_reset();
	cable_length_show(2);
	CHECK(strstr(out_buf, "about 41 m, from signal loss on cable losing 145% of 24 AWG solid copper (59 m as") != NULL, "59 m / 1.45 = 41 m");

	CHECK(cable_type_set(2, CABLE_NONE, 49) == CABLE_TYPE_BAD && cable_type_set(2, CABLE_NONE, 251) == CABLE_TYPE_BAD,
	      "a loss out of range refused");
	CHECK(cable_type_set(2, CABLE_TYPE(CAT8 + 1, AWG24, SOLID), 0) == CABLE_TYPE_BAD, "no 7th category");
	CHECK(cable_type_set(2, CABLE_TYPE(CAT5E, AWG28 + 1, SOLID), 0) == CABLE_TYPE_BAD, "no 6th wire size");
	CHECK(cable_type_set(2, 0x04, 0) == CABLE_TYPE_BAD, "a type without a category refused");
	CHECK(cable_type_get(2) == 145, "a refused setting leaves the old one");
	CHECK(cable_type_get(3) == CABLE_LOSS_REF, "other ports untouched");

	len_100m = 0x00ff;	/* the most the register holds */
	cable_type_set(2, CABLE_TYPE(CAT5E, AWG22, SOLID), 0);
	out_reset();
	cable_length_show(2);
	CHECK(strstr(out_buf, "about 323 m,") != NULL, "255 m / 0.79 = 323 m: no overflow");
	CHECK(cable_type_set(2, CABLE_NONE, 0) == CABLE_TYPE_OK, "cleared");
	CHECK(cable_type_get(2) == CABLE_LOSS_REF && cable_type_code(2) == CABLE_NONE, "not set again");

	machine_detected.isRTL8373 = 0;
	CHECK(cable_type_set(0, CABLE_TYPE(CAT5E, AWG26, STRANDED), 0) == CABLE_TYPE_NO_PHY, "RTL8372 port 1: refused, no length there");
	CHECK(cable_type_get(0) == 0 && cable_type_code(0) == CABLE_NONE, "and reported as having no type");
	machine_detected.isRTL8373 = 1;
}

int main(void)
{
	printf("== rtl837x_cabletest.c tests ==\n");
	t_plain();
	t_time();
	t_link_before();
	t_busy();
	t_link_length();
	t_cable_type();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}
