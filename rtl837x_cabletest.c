#include <stdint.h>
#include <stdbool.h>
#include "rtl837x_common.h"
#include "rtl837x_sfr.h"
#include "rtl837x_cabletest.h"
#include "rtl837x_phy.h"
#include "phy.h"
#include "machine.h"
#include "timer.h"
#include "ntp.h"

#pragma codeseg BANK3
#pragma constseg BANK3

#define RTCT_CTRL		0xa422
#define RTCT_CTRL_START		0x00f1
#define RTCT_CTRL_DONE		0x8000
#define RTCT_SRAM_ADDR		0xa436
#define RTCT_SRAM_DATA		0xa438
#define RTCT_SRAM_STATUS	0x8026
#define RTCT_SRAM_LEN		0x8028

#define RTCT_ST_BUSY		0x01
#define RTCT_ST_MISMATCH	0x06
#define RTCT_ST_OPEN		0x08
#define RTCT_ST_SHORT		0x10
#define RTCT_ST_OK		0x20
#define RTCT_ST_DONE		0x40
#define RTCT_ST_CROSS_SHORT	0x80

#define RTCT_LEN_ZERO		150
#define RTCT_LEN_PER_50CM	43

#define PHYSR_LINK		0x0004
#define PHYSR_SPEED(v)		((((v) & 0x0600) >> 7) | (((v) & 0x0030) >> 4))
#define PHYSR_100M		1
#define PHYSR_2G5		5
#define LINK_LEN_100M		0xa880	/* page 0xa88 reg 0x10: metres in bits 7..0 */
/* No 2.5G length: Realtek's r8125 driver reads bits 9..2 of 0xacba, but on
 * this switch it held 0x1414 on two 2.5G links of different lengths and
 * 0x1400 on 100M links, a setting rather than a length. */

#define PHY_POWER		0xa610
#define PHY_POWER_OFF		0x0800

#define BMCR_PDOWN_1G_FULL	0x0940
#define BMCR_1G_FULL		0x0140
#define BMCR_ANRESTART		0x0200

#define CT_IDLE			0
#define CT_SILENCE		1
#define CT_RUN			2
#define CT_POLL_TICKS		(SYS_TICK_HZ / 20)
#define CT_POLLS		100

extern __code const struct machine machine;
extern __xdata struct machine_runtime machine_detected;

__xdata uint8_t ct_state = CT_IDLE;
__xdata uint8_t ct_port;
static __xdata struct timer ct_timer;
__xdata uint8_t ct_polls;
__xdata uint8_t ct_valid;
__xdata uint8_t ct_have = 0;
__xdata uint32_t ct_when;	/* ntp_time_now() when the result came, 0 = time unknown */
__xdata uint8_t ct_pair;
__xdata uint8_t ct_flags;
__xdata uint16_t ct_bmcr;
/* The link before the test: PHYSR speed code, or CT_NO_LINK. A pair the link
 * ran on cannot be open or short, but the partner keeps sending on it while
 * the port is silenced, which the test can read as a short. */
#define CT_NO_LINK	0xff
__xdata uint8_t ct_link;
__xdata uint8_t ct_result[4];
__xdata uint16_t ct_len[4];
/* Per port: the cable's loss in % of 24 AWG solid copper (0 = not set) and its type. */
__xdata uint8_t cable_loss[9];
__xdata uint8_t cable_code[9];

void rtl_phy_cable_test_start(uint8_t port) __banked
{
	phy_write(port, PHY_MMD31, PHY_MMD31_FEDCR, BMCR_1G_FULL);
	phy_write(port, PHY_MMD31, RTCT_CTRL, RTCT_CTRL_START);
}

bool rtl_phy_cable_test_get_status(uint8_t port) __banked
{
	phy_read(port, PHY_MMD31, RTCT_CTRL);
	if (!(SFR_DATA_U16 & RTCT_CTRL_DONE))
		return false;

	for (ct_pair = 0; ct_pair < 4; ct_pair++) {
		// The flags are the low byte of the word, not the high one.
		phy_write(port, PHY_MMD31, RTCT_SRAM_ADDR, RTCT_SRAM_STATUS + (ct_pair << 2));
		phy_read(port, PHY_MMD31, RTCT_SRAM_DATA);
		ct_flags = SFR_DATA_U16;
		if (!(ct_flags & RTCT_ST_DONE))
			return false;
		if (ct_flags & RTCT_ST_OK)
			ct_result[ct_pair] = CABLE_RESULT_OK;
		else if (ct_flags & RTCT_ST_OPEN)
			ct_result[ct_pair] = CABLE_RESULT_OPEN;
		else if (ct_flags & RTCT_ST_SHORT)
			ct_result[ct_pair] = CABLE_RESULT_SAME_SHORT;
		else if (ct_flags & RTCT_ST_BUSY)
			ct_result[ct_pair] = CABLE_RESULT_UNSPEC;
		else if (ct_flags & RTCT_ST_CROSS_SHORT)
			ct_result[ct_pair] = CABLE_RESULT_CROSS_SHORT;
		else if (ct_flags & RTCT_ST_MISMATCH)
			ct_result[ct_pair] = CABLE_RESULT_MISMATCH;
		else
			ct_result[ct_pair] = CABLE_RESULT_UNSPEC;

		phy_write(port, PHY_MMD31, RTCT_SRAM_ADDR, RTCT_SRAM_LEN + (ct_pair << 2));
		phy_read(port, PHY_MMD31, RTCT_SRAM_DATA);
		ct_len[ct_pair] = SFR_DATA_U16;
		ct_len[ct_pair] = ct_len[ct_pair] > RTCT_LEN_ZERO ? ct_len[ct_pair] - RTCT_LEN_ZERO : 0;
		ct_len[ct_pair] = ct_len[ct_pair] * 5 / RTCT_LEN_PER_50CM;
	}
	return true;
}

static void cabletest_print(void)
{
	print_string("Cable test port ");
	print_phys_port(ct_port);
	if (!ct_valid) {
		print_string(": timed out\n");
		return;
	}
	write_char('\n');
	if (ct_when) {
		print_string("Tested ");
		ntp_print_stamp(ct_when);
		write_char('\n');
	}
	for (ct_pair = 0; ct_pair < 4; ct_pair++) {
		print_string("Pair ");
		write_char('A' + ct_pair);
		switch (ct_result[ct_pair]) {
		case CABLE_RESULT_OK:
			/* No fault to measure to: the far end as the PHY read it,
			 * when it read one. */
			if (!ct_len[ct_pair]) {
				print_string(": ok\n");
				continue;
			}
			print_string(": ok at ");
			break;
		case CABLE_RESULT_OPEN:
			print_string(": open at ");
			break;
		case CABLE_RESULT_SAME_SHORT:
			print_string(": short at ");
			break;
		case CABLE_RESULT_CROSS_SHORT:
			print_string(": short to another pair at ");
			break;
		case CABLE_RESULT_MISMATCH:
			print_string(": impedance mismatch at ");
			break;
		default:
			print_string(": unknown\n");
			continue;
		}
		itoa_short(ct_len[ct_pair] / 10);
		write_char('.');
		write_char('0' + ct_len[ct_pair] % 10);
		print_string(" m\n");
	}
	switch (ct_link) {
	case CT_NO_LINK:
		print_string("No link before the test\n");
		return;
	case 0:
		print_string("Linked at 10M");
		break;
	case PHYSR_100M:
		print_string("Linked at 100M");
		break;
	case 2:
		print_string("Linked at 1G");
		break;
	case PHYSR_2G5:
		print_string("Linked at 2.5G");
		break;
	default:
		return;
	}
	print_string(" before the test\n");
}

/* The ports with one of the switch's own 2.5G PHYs, which have the cable test
 * and the link-up length: every RJ45 port on an RTL8373, ports 5-8 on an
 * RTL8372 (its RTL8224). */
static bool ct_phy_ok(uint8_t port)
{
	return machine_detected.isRTL8373 || (port >= 4 && port <= 7);
}

uint8_t cable_link_length(uint8_t port) __banked
{
	__xdata uint8_t p = port;
	__xdata uint16_t v;

	if (!ct_phy_ok(p))
		return 0;
	phy_read(p, PHY_MMD31, PHY_MMD31_PHYSR);
	v = SFR_DATA_U16;
	if (!(v & PHYSR_LINK))
		return 0;
	switch (PHYSR_SPEED(v)) {
	case PHYSR_100M:
		phy_read(p, PHY_MMD31, LINK_LEN_100M);
		return SFR_DATA_U16 & 0xff;
	}
	return 0;
}

/* Loss of solid copper by wire size (22 23 24 26 28 AWG): 24 AWG / diameter */
static __code const uint8_t cable_gauge_loss[CABLE_GAUGES] = {79, 89, 100, 126, 159};
static __code const uint8_t cable_gauge_awg[CABLE_GAUGES] = {22, 23, 24, 26, 28};
static __code const char * __code const cable_cat_name[CABLE_CATS] = {
	"Cat5", "Cat5e", "Cat6", "Cat6a", "Cat7", "Cat8"
};
static __code const char * __code const cable_build_name[CABLE_BUILDS] = {
	" solid copper", " stranded copper", " solid CCA", " stranded CCA"
};

uint8_t cable_type_set(uint8_t port, uint8_t type, uint8_t loss) __banked
{
	__xdata uint8_t p = port;
	__xdata uint8_t c = type;
	__xdata uint16_t l = loss;

	if (!ct_phy_ok(p))
		return CABLE_TYPE_NO_PHY;
	if (c != CABLE_NONE) {
		if (!(c >> 5) || (c >> 5) > CABLE_CATS || ((c >> 2) & 7) >= CABLE_GAUGES)
			return CABLE_TYPE_BAD;
		l = cable_gauge_loss[(c >> 2) & 7];
		if (c & CABLE_STRANDED)
			l = (l * 120 + 50) / 100;
		if (c & CABLE_CCA)
			l = (l * 120 + 50) / 100;
	} else if (l && (l < CABLE_LOSS_MIN || l > CABLE_LOSS_MAX)) {
		return CABLE_TYPE_BAD;
	}
	cable_loss[p] = l;
	cable_code[p] = c;
	return CABLE_TYPE_OK;
}

uint8_t cable_type_get(uint8_t port) __banked
{
	__xdata uint8_t p = port;

	if (!ct_phy_ok(p))
		return 0;
	return cable_loss[p] ? cable_loss[p] : CABLE_LOSS_REF;
}

uint8_t cable_type_code(uint8_t port) __banked
{
	__xdata uint8_t p = port;

	return ct_phy_ok(p) ? cable_code[p] : CABLE_NONE;
}

static void cable_type_name(uint8_t p)
{
	__xdata uint8_t c = cable_code[p];

	if (c == CABLE_NONE) {
		print_string("cable losing ");
		itoa_short(cable_loss[p]);
		print_string("% of 24 AWG solid copper");
		return;
	}
	print_string(cable_cat_name[(c >> 5) - 1]);
	write_char(' ');
	itoa_short(cable_gauge_awg[(c >> 2) & 7]);
	print_string(" AWG");
	print_string(cable_build_name[c & 3]);
}

void cable_type_show(uint8_t port) __banked
{
	__xdata uint8_t p = port;

	print_string("Cable type: ");
	if (!cable_loss[p]) {
		print_string("not set, counted as 24 AWG solid copper\n");
		return;
	}
	cable_type_name(p);
	if (cable_code[p] != CABLE_NONE) {
		print_string(", ");
		itoa_short(cable_loss[p]);
		print_string("% of the loss of 24 AWG solid copper");
	}
	write_char('\n');
}

void cable_length_show(uint8_t port) __banked
{
	__xdata uint8_t p = port;
	__xdata uint8_t raw = cable_link_length(p);
	__xdata uint8_t loss;

	if (!raw)
		return;
	loss = cable_type_get(p);
	print_string("Cable length: about ");
	itoa_short(((uint16_t)raw * 100 + loss / 2) / loss);
	print_string(" m, from signal loss");
	if (loss != CABLE_LOSS_REF) {
		print_string(" on ");
		cable_type_name(p);
		print_string(" (");
		itoa_short(raw);
		print_string(" m as 24 AWG solid copper)");
	}
	write_char('\n');
}

void cabletest_run(void) __banked
{
	if (ct_state) {
		print_string("Cable test running on port ");
		print_phys_port(ct_port);
		write_char('\n');
		return;
	}
	if (!ct_phy_ok(phy_settings.port)) {
		print_string("No cable test on this PHY\n");
		return;
	}

	// A test started on a port that is off never ends and blocks the PHY until reset.
	phy_read(phy_settings.port, PHY_MMD31, PHY_POWER);
	if (SFR_DATA_U16 & PHY_POWER_OFF) {
		print_string("Port is off\n");
		return;
	}

	ct_port = phy_settings.port;
	phy_read(ct_port, PHY_MMD31, PHY_MMD31_PHYSR);
	ct_link = SFR_DATA_U16 & PHYSR_LINK ? PHYSR_SPEED(SFR_DATA_U16) : CT_NO_LINK;
	phy_read(ct_port, PHY_MMD31, PHY_MMD31_FEDCR);
	ct_bmcr = SFR_DATA_U16;

	// Forcing the speed leaves the link up; only a power-down silences the partner.
	phy_write(ct_port, PHY_MMD31, PHY_MMD31_FEDCR, BMCR_PDOWN_1G_FULL);
	timer_set(&ct_timer, SYS_TICK_HZ);
	ct_have = 0;
	ct_state = CT_SILENCE;
	print_string("Cable test started\n");
}

void cabletest_show(void) __banked
{
	if (ct_state)
		print_string("Cable test running\n");
	else if (ct_port != phy_settings.port || !ct_have)
		print_string("No cable test result\n");
	else
		cabletest_print();
}

void cabletest_tick(void) __banked
{
	if (ct_state == CT_SILENCE) {
		if (!timer_expired(&ct_timer))
			return;
		phy_read(ct_port, PHY_MMD31, PHY_POWER);
		if (SFR_DATA_U16 & PHY_POWER_OFF) {
			phy_write(ct_port, PHY_MMD31, PHY_MMD31_FEDCR, ct_bmcr);
			ct_state = CT_IDLE;
			print_string("Cable test aborted, port is off\n");
			return;
		}
		rtl_phy_cable_test_start(ct_port);
		ct_polls = CT_POLLS;
		timer_set(&ct_timer, CT_POLL_TICKS);
		ct_state = CT_RUN;
		return;
	}
	if (ct_state != CT_RUN || !timer_expired(&ct_timer))
		return;
	timer_restart(&ct_timer);

	ct_valid = rtl_phy_cable_test_get_status(ct_port);
	if (!ct_valid && --ct_polls)
		return;

	phy_write(ct_port, PHY_MMD31, RTCT_CTRL, 0);
	phy_write(ct_port, PHY_MMD31, PHY_MMD31_FEDCR, ct_bmcr | BMCR_ANRESTART);
	ct_when = ntp_time_now();
	ct_have = 1;
	ct_state = CT_IDLE;
	cabletest_print();
}
