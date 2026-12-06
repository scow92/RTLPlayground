#ifndef _POE_H_
#define _POE_H_

#include <stdint.h>
#include <stdbool.h>

#define POE_NONE	0x1000
#define RTL8238C	0x8239

#ifndef MACHINE_POE_CHIP
#define MACHINE_POE_CHIP POE_NONE
#endif

#if (MACHINE_POE_CHIP == RTL8238C)
#include "rtl8238c.h"
#elif (MACHINE_POE_CHIP != POE_NONE)
#error "Unsupported MACHINE_POE_CHIP"
#endif

/* PoE is present when the machine selects a controller. NO_POE=1 builds a PoE
 * board without it: the driver and every chip-agnostic consumer drop out, and
 * the `poe` command answers that the machine has no PoE. */
#if (MACHINE_POE_CHIP != POE_NONE) && !defined(NO_POE)
#define POE_PRESENT
#endif

void poe_init(void) __banked;

#ifdef POE_PRESENT

/* Bring PoE up: the driver does whatever its chip needs (e.g. upload firmware
 * and enable ports). Run at boot and on `poe load`; afterwards the controller
 * powers detected PDs. */
void poe_bringup(void) __banked;

/* Enable/disable PoE on a single port (`poe port <n> <on|off>`). port_num is
 * 0-based; port_on: 1 = enable, 0 = disable. */
void poe_port_set(uint8_t port_num, uint8_t port_on) __banked;

/* Enable/disable ALL ports at once (`poe global <on|off>` + the web UI's "All
 * PoE"). on: 1 = enable all, 0 = disable all. */
void poe_global_set(uint8_t on) __banked;

/*
 * Normalized per-port status. The driver decodes its (chip-specific) hardware
 * into these chip-agnostic fields, so the consumers - /poe.json and the web UI -
 * present PoE status with no knowledge of the controller at all. Set
 * poe_port_num (0-based), call poe_get_port(), read back:
 */
extern __xdata uint8_t poe_port_num;	// poe_get_port() input: port 0-based
extern __xdata uint8_t  poe_st_admin;	// 1 = administratively enabled
extern __xdata uint8_t  poe_st_on;	// 1 = actually delivering power to a PD
extern __xdata uint8_t  poe_st_class;	// PD class 0..8 (0xff = none / unknown)
extern __xdata uint8_t  poe_st_volt;	// port voltage, volts
extern __xdata uint16_t poe_st_ma;	// port current, mA
void poe_get_port(void) __banked;

/* `poe show`: per-port table from poe_get_port() */
void poe_show(void) __banked;

/*
 * `poe port <n> cycle [<s>]` (poe_cycle.c): switch a port off and, <s> seconds
 * later, on again, from the switch itself. poe_cycling has bit n set while
 * port n (0-based) waits to come back on. poe_cycle_cancel() drops a pending
 * cycle (POE_CYCLE_ALL: every port) when a later command sets the port.
 */
#if MACHINE_NUM_RJ45 > 8
#error "poe_cycling holds one bit per RJ45 port"
#endif
#define POE_CYCLE_OK	0
#define POE_CYCLE_OFF	1	/* the port is switched off: nothing to restart */
#define POE_CYCLE_BAD	2	/* no such port, or a time out of range */
#define POE_CYCLE_DEFAULT	5
#define POE_CYCLE_MIN	1
#define POE_CYCLE_MAX	120
#define POE_CYCLE_ALL	0xff
extern __xdata uint8_t poe_cycling;
uint8_t poe_cycle_start(uint8_t port, uint8_t secs) __banked;
void poe_cycle_cancel(uint8_t port) __banked;
void poe_cycle_tick(void) __banked;

#endif /* POE_PRESENT */

#endif
