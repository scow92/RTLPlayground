#ifndef _RTL837X_CABLETEST_H_
#define _RTL837X_CABLETEST_H_

#include <stdint.h>
#include <stdbool.h>

#define CABLE_RESULT_UNSPEC		0
#define CABLE_RESULT_OK			1
#define CABLE_RESULT_OPEN		2
#define CABLE_RESULT_SAME_SHORT		3
#define CABLE_RESULT_CROSS_SHORT	4
#define CABLE_RESULT_MISMATCH		5

void rtl_phy_cable_test_start(uint8_t port) __banked;
bool rtl_phy_cable_test_get_status(uint8_t port) __banked;

void cabletest_run(void) __banked;
void cabletest_show(void) __banked;
void cabletest_tick(void) __banked;

/*
 * The cable length the PHY works out from signal loss while the link is up,
 * in metres: the registers Realtek's own r8125 driver reads
 * (rtl8125_get_cp_len). Checked against known cables at 100M and 2.5G only;
 * 0 at any other speed, with the link down, or on a port without one of the
 * switch's own 2.5G PHYs. Lossy cable (thin stranded patch cable, copper-clad
 * aluminium) reads long: it is the length of solid cable losing as much.
 */
uint8_t cable_link_length(uint8_t port) __banked;
/* `port <n> show`: "Cable length: about <n> m, from signal loss", if known. */
void cable_length_show(uint8_t port) __banked;

#endif
