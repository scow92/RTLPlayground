/*
 * test_poe_cycle.c - poe/poe_cycle.c (`poe port <n> cycle`) compiled
 * unmodified, against a PSE stub that records every port switch and a ticks
 * counter the test moves by hand.
 */
#include <stdint.h>
#include <stdio.h>

#include "rtl837x_common.h"
#include "machine.h"
#include "timer.h"
#include "poe.h"
#include <test/support.h>

volatile uint32_t ticks;

/* The chip-agnostic interface poe_cycle.c calls (poe/poe.h). */
__xdata uint8_t poe_port_num;
__xdata uint8_t poe_st_admin, poe_st_on, poe_st_class, poe_st_volt;
__xdata uint16_t poe_st_ma;

static uint8_t admin[8];
static int sets, last_port, last_on;

void poe_get_port(void)
{
	poe_st_admin = admin[poe_port_num];
}

void poe_port_set(uint8_t port_num, uint8_t port_on)
{
	admin[port_num] = port_on;
	sets++;
	last_port = port_num;
	last_on = port_on;
}

static void reset(void)
{
	for (int i = 0; i < 8; i++)
		admin[i] = 1;
	sets = 0;
	last_port = last_on = -1;
	poe_cycle_cancel(POE_CYCLE_ALL);
	ticks = 1000;
}

static void t_cycle(void)
{
	printf("[test] a cycle switches the port off, then on after the time given\n");
	reset();
	CHECK(poe_cycle_start(2, 5) == POE_CYCLE_OK, "accepted");
	CHECK(sets == 1 && last_port == 2 && last_on == 0, "port 3 switched off at once");
	CHECK(poe_cycling == 0x04, "port 3 marked as cycling");
	ticks += 5 * SYS_TICK_HZ - 1;
	poe_cycle_tick();
	CHECK(sets == 1 && !admin[2], "still off one tick early");
	ticks += 1;
	poe_cycle_tick();
	CHECK(sets == 2 && last_port == 2 && last_on == 1, "on again after 5 s");
	CHECK(poe_cycling == 0, "no longer cycling");
	poe_cycle_tick();
	CHECK(sets == 2, "switched on once only");
}

static void t_off_port(void)
{
	printf("[test] a port that is off is not switched on by a cycle\n");
	reset();
	admin[4] = 0;
	CHECK(poe_cycle_start(4, 5) == POE_CYCLE_OFF, "refused");
	CHECK(sets == 0 && poe_cycling == 0, "nothing switched, nothing pending");
}

static void t_bounds(void)
{
	printf("[test] out-of-range ports and times are refused\n");
	reset();
	CHECK(poe_cycle_start(MACHINE_NUM_RJ45, 5) == POE_CYCLE_BAD, "port past the last RJ45 port");
	CHECK(poe_cycle_start(0, 0) == POE_CYCLE_BAD, "0 s");
	CHECK(poe_cycle_start(0, POE_CYCLE_MAX + 1) == POE_CYCLE_BAD, "longer than the maximum");
	CHECK(sets == 0, "nothing switched");
	CHECK(poe_cycle_start(0, POE_CYCLE_MAX) == POE_CYCLE_OK, "the maximum is accepted");
}

static void t_cancel(void)
{
	printf("[test] a later command for the port cancels the pending switch-on\n");
	reset();
	poe_cycle_start(1, 5);
	poe_cycle_cancel(1);		/* `poe port 2 off` */
	ticks += 10 * SYS_TICK_HZ;
	poe_cycle_tick();
	CHECK(sets == 1 && !admin[1], "port 2 stays off");

	reset();
	poe_cycle_start(1, 5);
	poe_cycle_start(6, 5);
	poe_cycle_cancel(POE_CYCLE_ALL);	/* `poe global ...` or `poe load` */
	ticks += 10 * SYS_TICK_HZ;
	poe_cycle_tick();
	CHECK(sets == 2 && poe_cycling == 0, "nothing switched on after cancelling all");
}

static void t_two_ports_and_restart(void)
{
	printf("[test] ports cycle independently; a second cycle restarts the wait\n");
	reset();
	poe_cycle_start(0, 2);
	poe_cycle_start(7, 10);
	ticks += 2 * SYS_TICK_HZ;
	poe_cycle_tick();
	CHECK(admin[0] && !admin[7], "port 1 back after 2 s, port 8 still off");

	/* Cycling a port that is already waiting (so reads as off) is allowed. */
	ticks += 5 * SYS_TICK_HZ;
	CHECK(poe_cycle_start(7, 10) == POE_CYCLE_OK, "port 8 cycled again while off");
	ticks += 5 * SYS_TICK_HZ;
	poe_cycle_tick();
	CHECK(!admin[7], "the wait starts again: still off 10 s after the first cycle");
	ticks += 5 * SYS_TICK_HZ;
	poe_cycle_tick();
	CHECK(admin[7] && poe_cycling == 0, "on 10 s after the second cycle");
}

int main(void)
{
	printf("== poe/poe_cycle.c tests ==\n");
	t_cycle();
	t_off_port();
	t_bounds();
	t_cancel();
	t_two_ports_and_restart();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}
