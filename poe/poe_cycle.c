/*
 * `poe port <n> cycle [<s>]`: switch a port's PoE off and, after <s> seconds,
 * on again, to restart the device it powers. The switch turns the port back
 * on itself, so the restart also completes when the device being restarted
 * is the one the request came through (an access point, say).
 *
 * A port that is off is not switched on by a cycle. `poe port <n> on|off`,
 * `poe global on|off` and `poe load` cancel a pending cycle: the last command
 * wins. A cycle is never part of the startup configuration.
 */
#pragma codeseg BANK4
#pragma constseg BANK4

#include <stdint.h>
#include <stdbool.h>

#include "machine.h"
#include "rtl837x_common.h"
#include "timer.h"
#include "poe.h"

#ifdef POE_PRESENT

/* Bit n: port n (0-based) is off and waiting to be switched on again. */
__xdata uint8_t poe_cycling;
static __xdata struct timer poe_cycle_timer[MACHINE_NUM_RJ45];

uint8_t poe_cycle_start(uint8_t port, uint8_t secs) __banked
{
	__xdata uint8_t p = port;
	__xdata uint8_t s = secs;

	if (p >= MACHINE_NUM_RJ45 || s < POE_CYCLE_MIN || s > POE_CYCLE_MAX)
		return POE_CYCLE_BAD;
	poe_port_num = p;
	poe_get_port();
	if (!poe_st_admin && !(poe_cycling & (1 << p)))
		return POE_CYCLE_OFF;
	poe_port_set(p, 0);
	timer_set(&poe_cycle_timer[p], (clock_time_t)s * SYS_TICK_HZ);
	poe_cycling |= 1 << p;
	return POE_CYCLE_OK;
}

void poe_cycle_cancel(uint8_t port) __banked
{
	if (port == POE_CYCLE_ALL)
		poe_cycling = 0;
	else if (port < MACHINE_NUM_RJ45)
		poe_cycling &= ~(1 << port);
}

void poe_cycle_tick(void) __banked
{
	__xdata uint8_t p;

	if (!poe_cycling)
		return;
	for (p = 0; p < MACHINE_NUM_RJ45; p++) {
		if (!(poe_cycling & (1 << p)) || !timer_expired(&poe_cycle_timer[p]))
			continue;
		poe_cycling &= ~(1 << p);
		poe_port_set(p, 1);
	}
}

#endif /* POE_PRESENT */
