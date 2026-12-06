/*
 * test_page_poe.c - /poe.json and the "poe" flag of /information.json, from
 * httpd/page_impl.c compiled unmodified. Built twice: test_page_poe with a
 * PoE controller (MACHINE_POE_CHIP=RTL8238C, so POE_PRESENT) and
 * test_page_poe_none without one.
 *
 * The driver is replaced by a stub of the chip-agnostic status interface
 * (poe/poe.h). It is the only PoE function this binary provides: were
 * send_poe() to call poe_port_set(), poe_global_set() or poe_bringup(), the
 * test would not link, so /poe.json cannot change the PoE state.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#include "rtl837x_common.h"
#include "machine.h"
#include "page_impl.h"
#include <test/support.h>
#include <test/hw_mock.h>

extern uint8_t  outbuf[TCP_OUTBUF_SIZE];
extern uint16_t slen;

/* Absent from the build unless page_impl.c defines it (POE_PRESENT). */
void send_poe(void) __attribute__((weak));

static const char *body(void)
{
	outbuf[slen < TCP_OUTBUF_SIZE ? slen : TCP_OUTBUF_SIZE - 1] = 0;
	const char *p = strstr((const char *)outbuf, "\r\n\r\n");
	return p ? p + 4 : (const char *)outbuf;
}

static int has(const char *needle) { return strstr(body(), needle) != 0; }

/* Brackets and braces balance outside strings, quotes pair up. */
static int balanced(void)
{
	int depth = 0, instr = 0;
	for (const char *p = body(); *p; p++) {
		if (*p == '"') { instr = !instr; continue; }
		if (instr) continue;
		if (*p == '{' || *p == '[') depth++;
		if (*p == '}' || *p == ']') depth--;
		if (depth < 0) return 0;
	}
	return depth == 0 && !instr;
}

#ifdef POE_PRESENT
/* ---- the driver's status interface (poe/poe.c defines these on target) ---- */
uint8_t  poe_port_num;
uint8_t  poe_st_admin, poe_st_on, poe_st_class, poe_st_volt;
uint16_t poe_st_ma;

struct port_status { uint8_t admin, on, class, volt; uint16_t ma; };

/* `poe show` on a tested keepLiNK KP-9000-9XHPML-X (2M-PCB51-ML-V1.1): two class 4
 * PDs, one class 0 PD; port 8 switched off to cover admin 0. */
static const struct port_status measured[8] = {
	{ 1, 1,    4, 51, 157 },
	{ 1, 1,    4, 51, 136 },
	{ 1, 1,    0, 51,  35 },
	{ 1, 0, 0xff,  0,   0 },
	{ 1, 0, 0xff,  0,   0 },
	{ 1, 0, 0xff,  0,   0 },
	{ 1, 0, 0xff,  0,   0 },
	{ 0, 0, 0xff,  0,   0 },
};
static const struct port_status *table = measured;
/* poe_cycle.c is not linked: port 8 (bit 7) is off for a `poe port 8 cycle`. */
__xdata uint8_t poe_cycling = 0x80;
static int get_calls, order_ok;

void poe_get_port(void)
{
	if (poe_port_num != get_calls)
		order_ok = 0;
	get_calls++;
	if (poe_port_num >= 8) {
		poe_st_admin = poe_st_on = poe_st_volt = 0;
		poe_st_class = 0xff;
		poe_st_ma = 0;
		return;
	}
	poe_st_admin = table[poe_port_num].admin;
	poe_st_on = table[poe_port_num].on;
	poe_st_class = table[poe_port_num].class;
	poe_st_volt = table[poe_port_num].volt;
	poe_st_ma = table[poe_port_num].ma;
}

static void poe_json(void)
{
	hw_reset(); out_reset();
	get_calls = 0; order_ok = 1;
	send_poe();
}

static void t_poe_json(void)
{
	static const char want[] =
		"[{\"port\":1,\"admin\":1,\"on\":1,\"class\":4,\"v\":51,\"ma\":157,\"cyc\":0},"
		"{\"port\":2,\"admin\":1,\"on\":1,\"class\":4,\"v\":51,\"ma\":136,\"cyc\":0},"
		"{\"port\":3,\"admin\":1,\"on\":1,\"class\":0,\"v\":51,\"ma\":35,\"cyc\":0},"
		"{\"port\":4,\"admin\":1,\"on\":0,\"class\":255,\"v\":0,\"ma\":0,\"cyc\":0},"
		"{\"port\":5,\"admin\":1,\"on\":0,\"class\":255,\"v\":0,\"ma\":0,\"cyc\":0},"
		"{\"port\":6,\"admin\":1,\"on\":0,\"class\":255,\"v\":0,\"ma\":0,\"cyc\":0},"
		"{\"port\":7,\"admin\":1,\"on\":0,\"class\":255,\"v\":0,\"ma\":0,\"cyc\":0},"
		"{\"port\":8,\"admin\":0,\"on\":0,\"class\":255,\"v\":0,\"ma\":0,\"cyc\":1}]";

	printf("[test] /poe.json lists every PoE port from the driver's status\n");
	table = measured;
	poe_json();
	printf("  body: %s\n", body());
	CHECK(!strncmp((const char *)outbuf, "HTTP/1.1 200 OK\r\n", 17)
	      && strstr((const char *)outbuf, "Content-Type: application/json\r\n"),
	      "200 with the JSON header of the other routes");
	CHECK(!strcmp(body(), want), "body is the documented array, field for field, \"cyc\":1 on the port being cycled");
	CHECK(get_calls == MACHINE_NUM_RJ45 && order_ok,
	      "poe_get_port() once per port, ports 0..7 in order");
	CHECK(balanced(), "valid JSON");
	CHECK(slen <= TCP_OUTBUF_SIZE, "fits the buffer");
}

static void t_poe_json_wide(void)
{
	static const struct port_status wide[8] = {
		{ 1, 1, 8, 57, 1250 },	/* class 8, a four-digit current */
		{ 1, 1, 1, 44, 9 },
	};

	printf("[test] /poe.json prints class 8 and currents above 999 mA in full\n");
	table = wide;
	poe_json();
	CHECK(has("{\"port\":1,\"admin\":1,\"on\":1,\"class\":8,\"v\":57,\"ma\":1250,"),
	      "class 8, 57 V, 1250 mA");
	CHECK(has("{\"port\":2,\"admin\":1,\"on\":1,\"class\":1,\"v\":44,\"ma\":9,"),
	      "single-digit current");
	CHECK(has("{\"port\":3,\"admin\":0,\"on\":0,\"class\":0,\"v\":0,\"ma\":0,"),
	      "a zeroed entry stays a number, never empty");
	CHECK(balanced(), "valid JSON");
	table = measured;
}
#endif

static void t_info_flag(void)
{
	printf("[test] /information.json says whether /poe.json exists\n");
	hw_reset(); out_reset();
	send_basic_info();
#ifdef POE_PRESENT
	CHECK(has(",\"poe\":true}"), "\"poe\":true, the last member");
	CHECK(send_poe != NULL, "send_poe() is built");
#else
	CHECK(has(",\"poe\":false}"), "\"poe\":false, the last member");
	CHECK(send_poe == NULL, "send_poe() is not built at all");
#endif
	CHECK(has("\"flash_size\":\"2M\",\"poe\""), "the string before it is closed");
	CHECK(balanced(), "valid JSON");
}

int main(void)
{
#ifdef POE_PRESENT
	printf("== httpd/page_impl.c /poe.json tests (POE_PRESENT) ==\n");
	t_poe_json();
	t_poe_json_wide();
#else
	printf("== httpd/page_impl.c /poe.json tests (no PoE) ==\n");
#endif
	t_info_flag();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}
