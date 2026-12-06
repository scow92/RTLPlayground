/*
 * test_ntp_time.c - ntp.c's local time: `time` (ntp_show_time), the stamp a
 * cable test result carries (ntp_print_stamp) and the minutes the LED night
 * hours use (ntp_local_minutes), compiled unmodified against the register
 * mock, whose seconds counter stands in for the uptime.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "rtl837x_common.h"
#include "rtl837x_regs.h"
#include "ntp.h"
#include "dns.h"
#include "cmd_parser.h"
#include "uip/uip.h"
#include <test/support.h>
#include <test/hw_mock.h>

volatile uint32_t ticks;

/* The network side of ntp.c, never reached by these tests. */
struct dns_state dns_state;
void *uip_appdata;
u8_t uip_flags;
u16_t uip_len;
void dns_lookup(void) { }
void print_ip(uint8_t *ptr) { (void)ptr; }
void uip_send(const void *data, uint16_t len) { (void)data; (void)len; }
struct uip_udp_conn *uip_udp_new(uip_ipaddr_t *ripaddr, u16_t rport) { (void)ripaddr; (void)rport; return 0; }
void itoa_short(uint16_t v)
{
	char b[6]; int n = 0;
	do { b[n++] = '0' + v % 10; v /= 10; } while (v);
	while (n) write_char(b[--n]);
}

/* 2026-07-01 11:30:00 UTC (summer) and 2026-12-06 23:45:10 UTC (winter) */
#define SUMMER	1782905400u
#define WINTER	1796600710u

static void synced_at(uint32_t utc, int16_t offset, uint8_t dst)
{
	hw_reset();
	hw_reg_set(RTL837X_REG_SEC_COUNTER, 1000);	/* uptime 1000 s */
	ntp_state.synced = 1;
	ntp_state.utc = utc;
	ntp_state.at = 1000;
	ntp_state.offset = offset;
	ntp_state.dst = dst;
	ntp_state.stratum = 2;
	out_reset();
}

static void t_show_time(void)
{
	printf("[test] time: local time with zone and DST\n");
	synced_at(SUMMER, 60, NTP_DST_EU);
	ntp_show_time();
	CHECK(!strncmp(out_buf, "Time 2026-07-01 13:30:00 UTC+02:00 DST, synchronised 0 min ago", 62),
	      "summer, UTC+1 with EU DST: 13:30, offset shown with DST");
	synced_at(WINTER, 0, NTP_DST_EU);
	ntp_show_time();
	CHECK(!strncmp(out_buf, "Time 2026-12-06 23:45:10 UTC+00:00, synchronised", 47), "winter, UTC");
	synced_at(WINTER, 60, NTP_DST_OFF);
	ntp_show_time();
	CHECK(!strncmp(out_buf, "Time 2026-12-07 00:45:10 UTC+01:00,", 35), "crosses midnight into the next day");
	ntp_state.synced = 0;
	out_reset();
	ntp_show_time();
	CHECK(!strcmp(out_buf, "Time not synchronised\n"), "not synchronised");
}

static void t_now_and_stamp(void)
{
	printf("[test] ntp_time_now() moves with the uptime; a stamp prints a past time\n");
	synced_at(WINTER, 0, NTP_DST_EU);
	CHECK(ntp_time_now() == WINTER, "now = the synchronised time");
	hw_reg_set(RTL837X_REG_SEC_COUNTER, 1090);
	CHECK(ntp_time_now() == WINTER + 90, "90 s later");
	ntp_print_stamp(WINTER);
	CHECK(!strcmp(out_buf, "2026-12-06 23:45:10"), "stamp of the earlier time");
	CHECK(ntp_local_minutes() == 23 * 60 + 46, "minutes for the LED night hours: 23:46");
	ntp_state.synced = 0;
	CHECK(ntp_time_now() == 0 && ntp_local_minutes() == NTP_NO_TIME, "nothing before synchronisation");
}

int main(void)
{
	printf("== ntp.c local time tests ==\n");
	t_show_time();
	t_now_and_stamp();
	printf("\n%d checks, %d failed\n", tests_run, tests_failed);
	return tests_failed ? 1 : 0;
}
