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
 * Cable type (`port <n> cable`): category, wire size and conductor. From the
 * wire size and conductor the switch works out how much signal the cable
 * loses, in % of 24 AWG solid copper, and divides the length from signal loss
 * by it. At these frequencies the loss goes with 1 / wire diameter; stranded
 * wire loses 1.2 times as much (so 24 AWG stranded 1.2 and 26 AWG stranded
 * 1.51, the patch cord allowances of the cabling standards), copper-clad
 * aluminium an estimated 1.2 times (no standard figure: between copper and
 * aluminium). The category is kept and shown; it does not change the loss.
 * A loss in % can also be set directly.
 */
#define CABLE_CATS		6	/* Cat5 Cat5e Cat6 Cat6a Cat7 Cat8 */
#define CABLE_GAUGES		5	/* 22 23 24 26 28 AWG */
#define CABLE_BUILDS		4	/* solid copper, stranded copper, solid CCA, stranded CCA */
#define CABLE_STRANDED		0x01	/* in the conductor number */
#define CABLE_CCA		0x02
/* A type: category, wire size and conductor numbered from 0, in one byte */
#define CABLE_TYPE(cat, gauge, build)	((uint8_t)((((cat) + 1) << 5) | ((gauge) << 2) | (build)))
#define CABLE_NONE		0	/* no type: not set, or a loss set directly */
#define CABLE_LOSS_REF		100	/* 24 AWG solid copper; a port without a type */
#define CABLE_LOSS_MIN		50
#define CABLE_LOSS_MAX		250
#define CABLE_TYPE_OK		0
#define CABLE_TYPE_BAD		1	/* no such type, or a loss out of range */
#define CABLE_TYPE_NO_PHY	2	/* a port without the length from signal loss */
/* Set a type, or with CABLE_NONE a loss in % directly, or with both 0 nothing. */
uint8_t cable_type_set(uint8_t port, uint8_t type, uint8_t loss) __banked;
/* The port's loss in % (CABLE_LOSS_REF when not set), 0 on a port without the length. */
uint8_t cable_type_get(uint8_t port) __banked;
/* The port's type, CABLE_NONE when not set or a loss was set directly. */
uint8_t cable_type_code(uint8_t port) __banked;
/* "Cable type: Cat5e 26 AWG stranded copper, 151% of the loss of 24 AWG solid copper" */
void cable_type_show(uint8_t port) __banked;

#endif
