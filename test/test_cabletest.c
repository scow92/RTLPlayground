/*
 * test_cabletest.c - rtl837x_cabletest.c compiled unmodified against a mock
 * PHY that runs the Realtek cable test (RTCT) after a set number of polls,
 * and a PoE cycle stub. Covers the plain test and `cabletest poeoff`.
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
#include "poe.h"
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

void print_phys_port(uint8_t port) { write_char(machine.log_to_phys_port[port] + '0'); }
void itoa_short(uint16_t v) { char b[8]; snprintf(b, sizeof b, "%u", v); print_string(b); }

void phy_read(uint8_t phy_id, uint8_t dev_id, uint16_t reg)
{
	(void)dev_id;
	mock_port = phy_id;
	switch (reg) {
	case 0xa400: SFR_DATA_U16 = fedcr; break;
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

/* --- PoE cycle stub ------------------------------------------------------ */
static int cycle_port = -1, cycle_secs, cycle_answer = POE_CYCLE_OK;
uint8_t poe_cycle_start(uint8_t port, uint8_t secs)
{
	cycle_port = port;
	cycle_secs = secs;
	return cycle_answer;
}

/* RTCT raw length for metres: (len - 150) * 5 / 43 tenths of a metre */
static uint16_t raw_len(unsigned tenths) { return 150 + (tenths * 43 + 4) / 5; }

static void reset(void)
{
	fedcr = 0x1140; power = 0; ctrl = 0; started = 0; polls_left = 3;
	cycle_port = -1; cycle_secs = 0; cycle_answer = POE_CYCLE_OK;
	pair_flags[0] = 0x60; pair_len[0] = 0;		/* done, ok */
	pair_flags[1] = 0x60; pair_len[1] = 0;
	pair_flags[2] = 0x50; pair_len[2] = raw_len(155);	/* done, short at 15.5 m */
	pair_flags[3] = 0x50; pair_len[3] = raw_len(152);
	phy_settings.port = 3;				/* front port 4 */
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
	cabletest_run(0);
	CHECK(strstr(out_buf, "Cable test started\n") != NULL, "started");
	CHECK(cycle_port == -1, "PoE untouched");
	CHECK(fedcr == 0x0940, "PHY powered down to silence the partner");
	run_ticks(SYS_TICK_HZ - 1);
	CHECK(!started, "not measuring during the 1 s silence");
	out_reset();
	run_ticks(2 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Cable test port 4\nPair A: ok\nPair B: ok\nPair C: short at 15.5 m\nPair D: short at 15.2 m\n") != NULL,
	      "result printed, no PoE note");
	CHECK(fedcr == (0x1140 | 0x0200), "the PHY's own setting is back, autonegotiation restarted");
}

static void t_poe_off(void)
{
	printf("[test] poeoff switches PoE off first and waits before testing\n");
	reset();
	cabletest_run(1);
	CHECK(strstr(out_buf, "Cable test started, PoE off for 20 s\n") != NULL, "started, says PoE is off");
	CHECK(cycle_port == 3 && cycle_secs == 20, "front port 4 = PoE port index 3 cycled for 20 s");
	CHECK(fedcr == 0x1140, "the link is left alone while the device loses power");
	run_ticks(3 * SYS_TICK_HZ - 1);
	CHECK(fedcr == 0x1140 && !started, "still waiting just before 3 s");
	run_ticks(1);
	CHECK(fedcr == 0x0940, "then the usual silence");
	out_reset();
	run_ticks(3 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Cable test port 4, PoE off\nPair A: ok\n") != NULL, "result marked as taken with PoE off");
	out_reset();
	cabletest_show();
	CHECK(strstr(out_buf, "Cable test port 4, PoE off\n") != NULL, "show repeats it");
	out_reset();
	cabletest_run(0);
	run_ticks(3 * SYS_TICK_HZ);
	CHECK(strstr(out_buf, "Cable test port 4\nPair A") != NULL, "a later plain test drops the note");
}

static void t_poe_refused(void)
{
	printf("[test] poeoff on a port without PoE power does nothing\n");
	reset();
	cycle_answer = POE_CYCLE_OFF;
	cabletest_run(1);
	CHECK(strstr(out_buf, "PoE is off on this port\n") != NULL, "says PoE is off");
	CHECK(fedcr == 0x1140, "port untouched");
	out_reset();
	cabletest_show();
	CHECK(strstr(out_buf, "Cable test running") == NULL, "no test running");

	reset();
	cycle_answer = POE_CYCLE_BAD;
	phy_settings.port = 8;
	cabletest_run(1);
	CHECK(strstr(out_buf, "No PoE on this port\n") != NULL, "port past the PoE ports");
}

static void t_busy(void)
{
	printf("[test] a second start while one runs is refused\n");
	reset();
	cabletest_run(1);
	out_reset();
	cabletest_run(1);
	CHECK(strstr(out_buf, "Cable test running on port 4\n") != NULL, "refused");
	CHECK(cycle_secs == 20, "PoE cycled once");
	run_ticks(10 * SYS_TICK_HZ);
}

int main(void)
{
	printf("== rtl837x_cabletest.c tests ==\n");
	t_plain();
	t_poe_off();
	t_poe_refused();
	t_busy();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}
