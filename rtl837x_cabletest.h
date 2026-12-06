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
/* `port <n> show`: "Cable length: about <n> m, from signal loss", if known,
 * corrected for the port's cable type. */
void cable_length_show(uint8_t port) __banked;

/*
 * Cable type (`port <n> cable`): how much signal the port's cable loses, as a
 * percentage of standard solid cable. The length from signal loss is divided
 * by it. The cabling standards allow patch cords 1.2 (24 AWG stranded) to 1.5
 * (26 AWG stranded) times the loss of solid cable.
 */
#define CABLE_SOLID		100
#define CABLE_PATCH24		120
#define CABLE_PATCH26		150
#define CABLE_LOSS_MIN		100
#define CABLE_LOSS_MAX		250
#define CABLE_TYPE_OK		0
#define CABLE_TYPE_BAD		1	/* out of range */
#define CABLE_TYPE_NO_PHY	2	/* a port without the length from signal loss */
uint8_t cable_type_set(uint8_t port, uint8_t loss) __banked;
/* The port's cable type (CABLE_SOLID ...), 0 on a port without the length. */
uint8_t cable_type_get(uint8_t port) __banked;
/* "Cable type: 26 AWG patch cable" */
void cable_type_show(uint8_t port) __banked;

#endif
