#!/usr/bin/env python3
"""Serve files from the current directory and provide the example device API."""

import os
import secrets
from random import randint
from threading import Timer
import time
import re
import argparse
from email.parser import BytesParser
from email.policy import default
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

HOST = "0.0.0.0"
PORT = 8081
PASSWORD = "1234"
VERBOSE = False
PORTS = 6
N_COUNTERS = 52
VLAN_MAX_ID = 4094
L2_MAX_TRANSFER = 5

ROOT = Path.cwd().resolve()

machine_config = {
    "phys_to_log_port": [ 4, 5, 6, 7, 3, 8 ],
    "is_sfp": [0, 0, 0, 0, 0, 0, 1]
}
l2_entries = [
    { "mac": "00:01:2f:00:00:01", "vlan":"001", "type":'l', "port":7, "idx":0x10 },
    { "mac": "00:06:78:00:00:02", "vlan":"001", "type":'l', "port":7, "idx":0x20 },
    { "mac": "00:01:2e:00:00:03", "vlan":"001", "type":'s', "port":7, "idx":0x30 },
    { "mac": "60:7d:09:00:00:04", "vlan":"001", "type":'l', "port":7, "idx":0x40 },
    { "mac": "1c:2a:a3:00:00:05", "vlan":"001", "type":'l', "port":7, "idx":0x50 },
    { "mac": "1c:2a:a3:00:00:06", "vlan":"001", "type":'s', "port":7, "idx":0x60 },
    { "mac": "02:e0:4c:00:00:07", "vlan":"001", "type":'l', "port":7, "idx":0x70 },
    { "mac": "00:e0:4c:00:00:08", "vlan":"001", "type":'l', "port":4, "idx":0x80 },
    { "mac": "1c:2a:a3:00:00:09", "vlan":"001", "type":'l', "port":9, "idx":0x90 },  # CPU-Port
    { "mac": "3c:8c:f8:00:00:0a", "vlan":"001", "type":'l', "port":7, "idx":0xa0 },
    { "mac": "00:01:2e:00:00:0b", "vlan":"001", "type":'l', "port":7, "idx":0xb0 },
    { "mac": "00:01:2f:00:01:01", "vlan":"001", "type":'l', "port":7, "idx":0xc0 }
]

state = {
    "lldp_enabled": False,
    # PoE admin state of the RJ45 ports 1-4; ports 1 and 2 have a powered device
    "poe_admin": {1: True, 2: True, 3: True, 4: True},
    "poe_cycle": {},
    "led": {"off": False, "night": None},
    "cabletest": None,
    # `port <n> cable`: per RJ45 port (loss in % of 24 AWG solid copper, type byte)
    "cable": {},
    "vlans": {
        1: {"active": True, "name": "", "untagged":[3,4,5,6,7,8], "tagged":[], "pvid":[3,4,5,6,7,8]},
        64: {"active": True, "name": "sixtyFour", "untagged": [1], "tagged": [2], "pvid":[1]}
    },
    "cmd_history": [],
    "mgmt_vlan": 1,
    "lacp_enabled": True,
    "lags": [
                {"lagNum":0,"type":"static","members":[],"hash":"3f"},
                {"lagNum":1,"type":"lacp","members":[5,6],"active_members":[6],"valid":1,"aggregator":"ce654f01cb99","hash":"7e"},
                {"lagNum":2,"type":"static","members":[],"hash":"3f"},
                {"lagNum":3,"type":"static","members":[],"hash":"3f"}
            ],
    "lacp": [
                {"cfg":[],"aggValid":0,"agg":"000000000000","members":[]},
                {"cfg":[5,6], "aggValid": 1, "agg": "ce654f01cb99", "members": [5]},
                {"cfg":[],"aggValid":0,"agg":"000000000000","members":[]},
                {"cfg":[],"aggValid":0,"agg":"000000000000","members":[]}
            ],
    "lacp_ports": []
}

hashTag = {"spa":    1,
           "smac":   2,
           "dmac":   4, 
           "sip":    8,
           "dip":   16,
           "sport": 32,
           "dport": 64,
          }

tx_g = [0] * PORTS
rx_g = [0] * PORTS
tx_b = [0] * PORTS
rx_b = [0] * PORTS
last_called = int(time.time())
started = int(time.time())

sessions = set()
uploaded_config = None

def vprint(string):
    if VERBOSE:
        print(string)

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        self._update_lacp_ports()         # Initialize LACP ports
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def api_handlers(self,query):
        return {
            "/bandwidth.json": self._api_bandwidth,
            "/cmd_log": self._api_cmd_log,
            "/counters.json": self._api_counters,
            "/debug": self._api_debug,
            "/eee.json": self._api_eee,
            "/information.json": self._api_information,
            "/isolation.json": self._api_isolation,
            "/l2.json": lambda: self._api_l2(query),
            "/lldp.json": self._api_lldp,
            "/poe.json": self._api_poe,
            "/lag.json": self._api_lag,
            "/mirror.json": self._api_mirror,
            "/ports.json": self._api_ports,
            "/traffic.json": self._api_traffic,
            "/storm.json": self._api_storm,
            "/stp.json": self._api_stp,
            "/stpcnt.json": self._api_stpcnt,
            "/vlan.json": lambda: self._api_vlan(query),
            "/vlanlist.json": self._api_vlanlist,
        }

    def _send(self, status, body=b"", content_type="text/plain",
              headers=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _json(self, value, headers=()):
        import json

        body = json.dumps(value, separators=(",", ":")).encode("utf-8")
        return self._send(
            200, body, "application/json", headers=headers
        )

    def _redirect(self, location, headers=()):
        return self._send(
            302, headers=(("Location", location), *headers)
        )

    def _authenticated(self):
        for item in self.headers.get("Cookie", "").split(";"):
            name, _, value = item.strip().partition("=")
            if name == "session" and value in sessions:
                return True
        return False

    def _protected(self):
        if not self._authenticated():
            self._send(401, b"Unauthorized\n")
            return True
        return False

    @staticmethod
    def _int_param(query, name):
        try:
            return int(query.get(name, ["0"])[0], 0)
        except ValueError:
            return 0

    def _api_response(self, path, query):
        handler = self.api_handlers(query).get(path)
        return handler() if handler else {}

    def do_GET(self):
        global uploaded_config

        parsed = urlsplit(self.path)
        path = unquote(parsed.path)
        query = parse_qs(parsed.query)

        if path in self.api_handlers(None).keys():
            if self._protected():
                return
            result = self._api_response(path, query)
            if isinstance(result, tuple):
                body, content_type = result
                return self._send(200, body, content_type)
            return self._json(
                result,
                headers=(("Cache-Control", "no-cache"),)
                if path in ("/status.json", "/counters.json")
                else (),
            )

        if path == "/config" and uploaded_config is not None:
            if self._protected():
                return
            return self._send(200, uploaded_config, "text/plain")

        if not self._authenticated() and path not in ("/login.html", "/favicon.ico"):
            return self._redirect("/login.html")

        # Resolve files under ROOT only; reject path traversal.
        relative = path.lstrip("/") or "index.html"
        target = (ROOT / relative).resolve()
        if target != ROOT and ROOT not in target.parents:
            return self._send(404, b"Not found\n")

        if not target.is_file():
            return self._send(404, b"Not found\n")

        try:
            data = target.read_bytes()
        except OSError:
            return self._send(404, b"Not found\n")

        import mimetypes

        mime = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        return self._send(
            200,
            data,
            f"{mime}",
            headers=(("Cache-Control", "max-age=60, must-revalidate"),),
        )

    def do_POST(self):
        global uploaded_config, state, started

        path = urlsplit(self.path).path

        if path == "/login":
            form = self._read_urlencoded_form()
            if form.get("pwd", [""])[0] == PASSWORD:
                token = secrets.token_urlsafe(32)
                sessions.add(token)
                return self._redirect(
                    "/index.html",
                    headers=((
                        "Set-Cookie",
                        f"session={token}; Path=/; SameSite=Strict; HttpOnly",
                    ),),
                )
            return self._redirect("/login.html")

        if self._protected():
            return

        if path == "/cmd":
            command = self._read_raw()
            state["cmd_history"].append(command)
            vprint(f"Received command: '{command}'")
            response, missing = self.parse_cmd(command.strip())

            if missing:
                return self._send(501, f"httpd_sim: no handler for {' '.join(missing)}\n".encode())

            if response is not None:
                return self._send(200, response, "text/plain")

            return self._send(
                200,
                b"<!DOCTYPE html> <html><head><title>Upload OK</title></head>"
                b"<body><h1>Command executed successully</h1></html>",
                "text/html",
            )

        if path in ("/upload", "/config"):
            if self.headers.get_content_type() != "multipart/form-data":
                return self._send(400, b"Expected multipart/form-data\n")

            parts = self._read_multipart()
            if parts is None:
                return self._send(400, b"Bad multipart request\n")

            file_data = next(
                (
                    data for content_type, data in parts
                    if content_type == "application/octet-stream"
                ),
                None,
            )
            if file_data is None:
                return self._send(
                    400, b"No application/octet-stream part\n"
                )

            if path == "/config":
                uploaded_config = file_data
            else:
                sessions.clear()
                started = int(time.time())

            return self._send(
                200,
                b"<!DOCTYPE html> <html><head><title>Upload OK</title></head>"
                b"<h1>File uploaded successfully</h1></body></html>",
                "text/html",
            )

        return self._send(404, b"Not found\n")

    def _read_raw(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8", errors="replace")
        return raw

    def _read_urlencoded_form(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8", errors="replace")
        return parse_qs(raw)

    def _read_multipart(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        content_type = self.headers.get("Content-Type", "")
        message = BytesParser(policy=default).parsebytes(
            b"Content-Type: "
            + content_type.encode("utf-8")
            + b"\r\nMIME-Version: 1.0\r\n\r\n"
            + raw
        )

        if not message.is_multipart():
            return None

        parts = []
        for part in message.iter_parts():
            parts.append((
                part.get_content_type(),
                part.get_payload(decode=True) or b"",
            ))
        return parts

    def parse_cmd(self, cmdstring):
        response = bytearray()
        missing = []
        for cmd in cmdstring.split("\n"):
            pieces = cmd.split(" ")
            if not pieces[0]:
                continue
            handler = self.get_parsers().get(pieces[0])
            if handler is None:
                print(f"httpd_sim: no handler for '{cmd}'")
                missing.append(pieces[0])
                continue
            result = handler(pieces)
            if(result is not None):
                response.extend(result)
                response.extend(b"\n")
        return response, missing

    def get_parsers(self):
        return {
            "vlan": self._parse_vlan,
            "lldp": self._parse_lldp,
            "poe": self._parse_poe,
            "pvid": self._parse_pvid,
            "dns": self._parse_dns,
            "ntp": self._parse_ntp,
            "lag": self._parse_lag,
            "laghash": self._parse_laghash,
            "led": self._parse_led,
            "port": self._parse_port,
        }

    def remove_vlan(self, id):
        global state
        if id in state["vlans"]:
            del state["vlans"][id]

    def newVlan(self, name):
        return {"active":True, "name":name, "untagged":[], "tagged":[], "pvid":[]}

    def _parse_vlan(self, pieces):
        global state
        vid = int(pieces[1]);
        startIndex=2
        name=""
        if len(pieces) > 2:
            if pieces[2] == "d":
                return self.remove_vlan(vid)
            elif pieces[2] == "mgmt":
                state["mgmt_vlan"] = vid
                return
            elif not re.match('^[0-9]+$', pieces[2]):
                name = pieces[2]
                startIndex=3

        if not vid in state["vlans"]:
            state["vlans"][vid] = self.newVlan(name)
        else:
            state["vlans"][vid]["name"] = name

        state["vlans"][vid]["tagged"] = []
        state["vlans"][vid]["untagged"] = []

        for i in pieces[startIndex:]:
            if i[-1] == "t":
                state["vlans"][vid]["tagged"].append(machine_config["phys_to_log_port"][int(i[:-1])-1])
            else:
                state["vlans"][vid]["untagged"].append(machine_config["phys_to_log_port"][int(i)-1])

    def _parse_pvid(self, pieces):
        global state
        port = int(pieces[1])
        vid = int(pieces[2])
        if(vid in state["vlans"]):
            state["vlans"][vid]["pvid"].append(machine_config["phys_to_log_port"][port-1])
        else :
            state["vlans"][vid] = self.newVlan("")

    def _parse_lag(self, pieces):
        global state
        
        lagNum = int(pieces[1]) - 1   # convert to internal index
        delete = lacp = False         # default setup a static lag
        if not pieces[2].isdigit():   # got a command
            delete = pieces[2]=="d"   # delete lag
            lacp = pieces[2]=="lacp"  # setup LACP based lag
            if lacp and pieces[3]=="off":  # delete LACP based lag
                delete = True
                lacp = False
                ports = []
            else:
                ports = [int(port) for port in pieces[3:]] 
        else:
            ports = [int(port) for port in pieces[2:]] 
        bitmask = 0
        for port in ports:
            bitmask |= 1 << (port - 1)
        if delete:
            # reset global LAG & LACP data to return in lag.json
            state["lacp"][lagNum] = {"cfg":[],"aggValid":0,"agg":"000000000000","members":[]}
            state["lags"][lagNum] = {"lagNum":lagNum,"type":"static","members":[],"hash":"3f"}

            # check if LACP is still to be active
            state["lacp_enabled"] = any([l["aggValid"] for l in state["lacp"]])
            result = f'port_lag_members_set, lag: {lagNum:02x}, members: 0x{bitmask:04x}'
        elif lacp:
            # Update global LAG data to return in lag.json
            state["lacp_enabled"] = True
            state["lags"][lagNum] = {
                "lagNum":lagNum,
                "type":"lacp",
                "members": ports,
                "active_members":[],
                "valid": False,
                "aggregator":"000000000000",
                "hash":"7e"
            }
            for port in ports:
              
              rt = randint(10,25)
              Timer(rt, self._activate_lacp_member,args=(lagNum, port,)).start()
            result = f'port_lag_members_set, lag: {lagNum:02x}, members: 0x{bitmask:04x}'
        else:
            # Update global LAG data to return in lag.json
            state["lags"][lagNum] = {
                "lagNum": lagNum,
                "type":"static",
                "members":ports,
                "hash":"3f"
            }
            result = f'port_lag_members_set, lag: {lagNum:02x}, members: 0x{bitmask:04x}'
        self._update_lacp_ports()
        return result.encode("utf-8")

    def _parse_laghash(self, pieces):
        lagNum = int(pieces[1]) - 1
        bitmask = 0
        for tag in pieces[2:]:
            bitmask |= hashTag[tag]
        # Update global LAG data to return in lag.json
        hashValue = f'{bitmask:02x}'
        state["lags"][lagNum]["hash"] = hashValue
        result = f'port_lag_hash_set, lag: {lagNum:02x}, hash: {hashValue}'
        return result.encode("utf-8")

    def _activate_lacp_member(self, lagNum, port):
        global state
        
        lag = state["lags"][lagNum]
        # note that the user can delete the LACP before the timer
        # triggered task is run. Guard for this by check the type
        if lag["type"]!="lacp":
            return
            
        active = randint(0, 100) < 90     # randomly allow a member activation to fail
        if active:
          lag["valid"] = 1
          lag["active_members"].append(port)

          if lag["aggregator"]=="000000000000" and active:
            # Random locally administered, unicast MAC address
            mac = bytearray(secrets.token_bytes(6))
            mac[0] = (mac[0] | 0x02) & 0xFE  # Set local bit; clear multicast bit

            lag["aggregator"] = "".join(f"{byte:02x}" for byte in mac)
            
        vprint(f'Updated LAG for port({port}): {lag}')
        self._update_lacp_ports()
        
    def _update_lacp_ports(self):
        global state
        
        # Initialize ports
        lacp_ports = [{"p":i,"lag":255,"a":"00","pt":"00","rs":0,"rx":"0000","psys":"000000000000"} 
                      for i in range(1, PORTS + 1)]
        # Determine LACP ports
        for lag in state["lags"]:
            if lag["type"]!="lacp":
                continue

            for port in lag["members"]:
                if port in lag.get("active_members",[]):
                    lacp_ports[port-1] = {"p": port,
                                          "lag": lag["lagNum"] + 1,
                                          "a": lag["aggregator"][2:4],
                                          "pt": lag["aggregator"][-2:],
                                          "rs":4,
                                          "rx":"0003",
                                          "psys": lag["aggregator"]
                                        }
                else:
                    lacp_ports[port-1] = {"p": port,
                                          "lag":lag["lagNum"] + 1,
                                          "a":"07",
                                          "pt":"40",
                                          "rs":0,
                                          "rx":"0000",
                                          "psys":"000000000000"}
        state['lacp_ports'] = lacp_ports
    def _parse_lldp(self, pieces):
        global state
        state["lldp_enabled"] = (pieces[0] == "on")

    def _parse_poe(self, pieces):
        global state
        admin = state["poe_admin"]
        if len(pieces) == 4 and pieces[1] == "port" and pieces[3] in ("on", "off"):
            admin[int(pieces[2])] = pieces[3] == "on"
        elif len(pieces) == 3 and pieces[1] == "global" and pieces[2] in ("on", "off"):
            for port in admin:
                admin[port] = pieces[2] == "on"
        elif len(pieces) == 2 and pieces[1] == "load":
            for port in admin:
                admin[port] = True
            state["poe_cycle"].clear()
            return b"PoE: type 0x3a, ok, all ports on"
        elif len(pieces) in (4, 5) and pieces[1] == "port" and pieces[3] == "cycle":
            port, secs = int(pieces[2]), int(pieces[4]) if len(pieces) == 5 else 5
            if not admin.get(port) and port not in state["poe_cycle"]:
                return b"PoE is off on this port"
            admin[port] = False
            state["poe_cycle"][port] = time.time() + secs
            return f"PoE off, back on in {secs} s".encode()
        if len(pieces) >= 3 and pieces[1] in ("port", "global") and pieces[-1] in ("on", "off"):
            if pieces[1] == "global":
                state["poe_cycle"].clear()
            else:
                state["poe_cycle"].pop(int(pieces[2]), None)

    def _poe_cycle_due(self):
        for port, until in list(state["poe_cycle"].items()):
            if time.time() >= until:
                state["poe_admin"][port] = True
                del state["poe_cycle"][port]

    def _parse_led(self, pieces):
        led = state["led"]
        if len(pieces) == 2 and pieces[1] in ("on", "off"):
            led["off"] = pieces[1] == "off"
        elif len(pieces) == 3 and pieces[1:] == ["night", "off"]:
            led["night"] = None
        elif len(pieces) == 4 and pieces[1] == "night":
            led["night"] = (pieces[2].zfill(5), pieces[3].zfill(5))
        elif len(pieces) == 1:
            night = "Night off" if not led["night"] else f"Night {led['night'][0]} {led['night'][1]}"
            return (f"LEDs {'off' if led['off'] else 'on'}\n{night}\n"
                    f"Now {'dark' if led['off'] else 'lit'}").encode()

    CABLE_CATS = ["cat5", "cat5e", "cat6", "cat6a", "cat7", "cat8"]
    CABLE_AWG = [22, 23, 24, 26, 28]
    CABLE_AWG_LOSS = [79, 89, 100, 126, 159]
    CABLE_BUILDS = ["solid", "stranded", "cca", "cca-stranded"]
    CABLE_BUILD_NAMES = ["solid copper", "stranded copper", "solid CCA", "stranded CCA"]

    @classmethod
    def _cable_type(cls, words):
        # as rtl837x_cabletest.c works it out: (loss, type byte), None if not a type
        try:
            k, g, b = cls.CABLE_CATS.index(words[0]), cls.CABLE_AWG.index(int(words[1])), cls.CABLE_BUILDS.index(words[2])
        except ValueError:
            return None
        loss = cls.CABLE_AWG_LOSS[g]
        for bit in (1, 2):
            if b & bit:
                loss = (loss * 120 + 50) // 100
        return loss, ((k + 1) << 5) | (g << 2) | b

    @classmethod
    def _cable_name(cls, loss, code):
        if not code:
            return f"cable losing {loss}% of 24 AWG solid copper"
        cat = ["Cat5", "Cat5e", "Cat6", "Cat6a", "Cat7", "Cat8"][(code >> 5) - 1]
        return f"{cat} {cls.CABLE_AWG[(code >> 2) & 7]} AWG {cls.CABLE_BUILD_NAMES[code & 3]}"

    def _parse_port(self, pieces):
        # the cable test and `port <n> show`; port settings are not simulated
        if len(pieces) == 3 and pieces[2] == "show":
            port = int(pieces[1])
            ours = "10Base-Half 10Base-Full 100Base-Half 100Base-Full 1000Base-Full 2500BaseN-Full"
            link, theirs = {
                1: ("2500M full duplex", ours.replace("BaseN", "Base")),
                3: ("100M full duplex", "10Base-Half 10Base-Full 100Base-Half 100Base-Full 1000Base-Full"),
                5: ("100M full duplex", "10Base-Half 10Base-Full 100Base-Half 100Base-Full"),
            }.get(port, ("Down", ""))
            # the length the PHY estimates from signal loss (port 3: thin patch cable reads long),
            # corrected for the port's cable type as the firmware does; none at 2.5G
            raw = {3: 59, 5: 9}.get(port)
            loss, code = state["cable"].get(port, (100, 0))
            line = ""
            if raw:
                line = f"Cable length: about {(raw * 100 + loss // 2) // loss} m, from signal loss"
                if loss != 100:
                    line += f" on {self._cable_name(loss, code)} ({raw} m as 24 AWG solid copper)"
                line += "\n"
            return (f"Logical Port: {port}\nName: \nLink speed: {link}\n"
                    f"AN enabled, advertising: {ours}\nLink Partner advertises: {theirs}\n" + line).encode()
        if len(pieces) >= 3 and pieces[2] == "cable":
            port = int(pieces[1])
            usage = b"port <port> cable [none|<category> <awg> <conductor>|<50-250>]\n"
            if len(pieces) == 6:
                set_to = self._cable_type(pieces[3:])
                if set_to is None:
                    return usage
                state["cable"][port] = set_to
            elif len(pieces) == 4 and pieces[3] == "none":
                state["cable"].pop(port, None)
            elif len(pieces) == 4 and pieces[3].isdigit() and 50 <= int(pieces[3]) <= 250:
                state["cable"][port] = (int(pieces[3]), 0)
            elif len(pieces) != 3:
                return usage
            loss, code = state["cable"].get(port, (100, 0))
            if port not in state["cable"]:
                kind = "not set, counted as 24 AWG solid copper"
            else:
                kind = self._cable_name(loss, code) + (f", {loss}% of the loss of 24 AWG solid copper" if code else "")
            return f"Logical Port: {port}\nCable type: {kind}\n".encode()
        if len(pieces) >= 3 and pieces[2] == "cabletest":
            port = int(pieces[1])
            if len(pieces) == 3:
                powered = any(p["port"] == port and p["on"] for p in self._api_poe())
                state["cabletest"] = (port, time.time() + 3, powered)
                return f"Logical Port: {port}\nCable test started".encode()
            if not state["cabletest"] or state["cabletest"][0] != port:
                return f"Logical Port: {port}\nNo cable test result".encode()
            _, until, powered = state["cabletest"]
            if time.time() < until:
                return f"Logical Port: {port}\nCable test running".encode()
            # the switch stamps its result when NTP has set its clock
            head = (f"Logical Port: {port}\nCable test port {port}\n"
                    f"Tested {time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(until))}")
            # the link before the test, as the firmware prints it after the pairs
            linked = ("2.5G" if port == 1 else "100M") if port % 2 else None
            tail = f"\nLinked at {linked} before the test" if linked else "\nNo link before the test"
            if powered:
                # a 10/100 PoE camera: its spare pairs are joined at its power input
                return (f"{head}\nPair A: ok at 39.8 m\nPair B: ok at 40.1 m\n"
                        "Pair C: short at 40.3 m\nPair D: short at 40.4 m" + tail).encode()
            if port == 3:
                # a cable with nothing at the far end
                return (f"{head}\nPair A: open at 12.5 m\nPair B: open at 12.5 m\n"
                        "Pair C: open at 12.6 m\nPair D: open at 12.5 m" + tail).encode()
            if port == 5:
                # a non-PoE 10/100 device whose spare pairs read short: a fault
                return (f"{head}\nPair A: ok\nPair B: ok\n"
                        "Pair C: impedance mismatch at 8.1 m\n"
                        "Pair D: short to another pair at 8.0 m" + tail).encode()
            if port == 2:
                # a cable with nothing at the far end
                return (f"{head}\nPair A: open at 2.3 m\nPair B: open at 2.3 m\n"
                        "Pair C: open at 2.4 m\nPair D: open at 2.3 m" + tail).encode()
            # a good cable: the far end read on each pair, the first two at a
            # joint on the way, as a 4 m patch cable read
            return (f"{head}\nPair A: ok at 0.9 m\nPair B: ok at 1.0 m\n"
                    "Pair C: ok at 4.4 m\nPair D: ok at 4.4 m" + tail).encode()

    def _api_poe(self):
        # the shape send_poe() writes: volts and milliamps as integers
        self._poe_cycle_due()
        drawn = {1: (4, 52, 145), 3: (2, 52, 98)}
        result = []
        for port, admin in sorted(state["poe_admin"].items()):
            cls, volt, ma = drawn.get(port, (0, 0, 0))
            on = admin and port in drawn
            result.append({"port": port, "admin": int(admin), "on": int(on),
                           "class": cls if on else 0, "v": volt if on else 0,
                           "ma": ma if on else 0, "cyc": int(port in state["poe_cycle"])})
        return result

    def _parse_ntp(self, pieces):
        global state
        return b"NTP off, server pool.ntp.org, address 0.0.0.0, interval 60 min, timezone +00:00, dst off\nTime not synchronised"

    def _parse_dns(self,pieces):
        global state
        return b"DNS servers 0.0.0.0 0.0.0.0, from DHCP 0.0.0.0"

    def _api_storm(self):
        global state
        return [
            {
                "port": i,
                "bcast":  {"enabled": (i==3), "unit":("kbit/s" if i != 3 else "pps"), "rate": ("0x000000" if i !=3 else "0x000037") },
                "mcast":  {"enabled": (i==3), "unit":("kbit/s" if i != 3 else "pps"), "rate": ("0x000000" if i !=3 else "0x000047") },
                "ucast":  {"enabled": (i==3), "unit":"pps", "rate": ("0x000000" if i !=3 else "0x000057") },
                "umcast": {"enabled": (i==3), "unit":("kbit/s" if i != 3 else "pps"), "rate": ("0x000000" if i !=3 else "0x000031") }
            }
            for i in range(1, PORTS + 1)
        ]
    def _api_stp(self):
        return {
            "on":True,
            "type":"rstp",
            "prio":8,
            "hello":2,
            "maxage":20,
            "fwd":15,
            "txhold":6,
            "bh": "flood",
            "pcs": "short",
            "rootPrio":"8000",
            "rootMac":"060f00124737",
            "myMac":"060f00124737",
            "cost":"00000000",
            "weRoot":True,
            "rootPort":False,
            "tc":"0000",
            "ports":[
                ({"p":i,"lag":0,"mbr":[],"st":3,"role":2,"f":5,"pc":"00000000","prio":128,"p2":0,"db":"8000060f00124737","dp":"8009","dc":"00000000"})
                for i in range(1, PORTS + 1)
            ] + [
                {"p":102,"st":3,"role":2,"f":69,"pc":"00000000","mbr":[6],"prio":128,"p2":0,"lk":1,"lg":0,"db":"8000060f00124737","dp":"8066","dc":"00000000"}
            ]
        }

    def _api_stpcnt(self):
        return {
                "on":True,
                "hz":50,
                "tc":"0002",
                "ports":[(
                    {"p":i,"c":"000000000000927000000000000000004903"} if i == 1 else
                    {"p":i,"c":"000091c60000000300000002000000000008"} if i == 2 else
                    {"p":i,"c":"000091c80000000300000002000000030009"} if i == 3 else
                    {"p":i,"c":"00000000000000000000000000000000ffff"} ) for i in range(1, PORTS + 1)
                ]
            }

    def _api_ports(self):
        global last_called, machine_config
        now = max(int(time.time()), last_called + 1)
        elapsed = now - last_called
        ports = []

        for i in range(1, PORTS + 1):
            n = i - 1
            item = {
                "port": i,
                "name": "",
                "isSFP": machine_config["is_sfp"][i] == 1,
                "enabled": int(i % 4 != 0),
                "mtu": f"0x{16383 if i % 2 else 1522:04x}",
            }

            if machine_config["is_sfp"][i]:
                item.update({
                    "sfp_vendor": "OEM",
                    "sfp_model": "10G-SFP+",
                    "sfp_serial": "12345678",
                    "sfp_options": "0x68",
                    "sfp_temp": f"0x{0x28fb + secrets.randbelow(100):04x}",
                    "sfp_vcc": f"0x{0x7eda + secrets.randbelow(100):04x}",
                    "sfp_txbias": f"0x{0x0d24 + secrets.randbelow(100):04x}",
                    "sfp_txpower": f"0x{0x14bd + secrets.randbelow(100):04x}",
                    "sfp_rxpower": "0x0000",
                    "sfp_laser": "0x0000",
                })
            else:
                if i == 1:
                    item["adv"] = [ "2.5G" ]
                elif i == 2:
                    item["adv"] = [ "10M-HD", "10M-FD" ]
                else:
                    item["adv"] = [ "100M-HD" ]
                item["cable"], item["cableType"] = state["cable"].get(i, (100, 0))

            ports.append(item)

        last_called = now
        return ports

    def _api_traffic(self):
        global last_called, machine_config
        now = max(int(time.time()), last_called + 1)
        elapsed = now - last_called
        ports = []

        for i in range(1, PORTS + 1):
            n = i - 1
            if i % 2:
                rate = 2_400_000_000 if i == 1 else 950_000_000
                tx_g[n] += rate * elapsed
                rx_g[n] += rate * elapsed
                tx_b[n] += rate * elapsed // 10_000_000
                if i == 5:
                    rx_b[n] += 3 * elapsed  # a port with a marginal cable
            item = {
                "port": i,
                "name": "",
                "link": ("10G" if i == 1 else "100M-HD") if i % 2 else "DOWN",
                "macs": "0x01",
                "txG": f"0x{tx_g[n]:016x}",
                "txB": f"0x{tx_b[n]:016x}",
                "rxG": f"0x{rx_g[n]:016x}",
                "rxB": f"0x{rx_b[n]:016x}",
            }
            ports.append(item)

        last_called = now
        return ports

    def _api_eee(self):
        global state, machine_config
        return [
            {
                "port": i,
                "isSFP": machine_config["is_sfp"][i] == 1,
                "advertised": ["2.5G", "1G", "100M"],
                "linkPartner": ["2.5G", "1G", "100M"],
                "active": int(i % 2 == 1),
            }
            for i in range(1, PORTS + 1)
        ]

    def _api_bandwidth(self):
        ports = []
        for i in range(1, PORTS + 1):
            ingress_limited = i % 2 == 1
            egress_limited = i % 4 != 0
            ports.append({
                "port": i,
                "iLimited": (ingress_limited),
                "iAction": "fc" if ingress_limited else "drop",
                "iBW": f"0x{0x100 if ingress_limited else 0xfffff:08x}",
                "eLimited": (egress_limited),
                "eBW": f"0x{0x1000 if egress_limited else 0xfffff:08x}",
            })
        return ports

    def _api_mirror(self):
        return {
            "mirrorPort": 2,
            "enabled": True,
            "mirror_rx": [6,5],
            "mirror_tx": [6,4]
        }

    def _api_lacp(self):
        global state

        return {
            "on": state["lacp_enabled"],
            "lags": state["lacp"],
            "ports": state["lacp_ports"]
        }

    def _api_lag(self):
        global state

        return {
            "lags": state["lags"],
            "ports": state["lacp_ports"]
            }

    def _api_lldp(self):
        return {
            "on": True,
            "portStatus": [
                {
                    "port": i,
                    "name": "",
                    "permitted": True,
                }
                for i in range(1, PORTS + 1)
            ],
            "neighbors": [
                {
                    "port": 3,
                    "chassis": "00:11:22:33:44:55",
                    "portId": "eth0",
                    "sysName": "desk-pc",
                    "portDesc": "onboard nic",
                    "mgmtAddr": "10.0.0.7",
                    "caps": 128,
                    "pvid": 20,
                    "mtu": 1518,
                    "agg": 1,
                    "warn": 3,
                    "ttl": 117,
                    "age": 3,
                }
            ],
        }

    def _api_counters(self):
        return [f"0x{0x1234 + i:016x}" for i in range(N_COUNTERS)]

    def _api_vlanlist(self):
        global state
        vlan_list = []
        for i in state["vlans"].keys():
            if i in state["vlans"] and state["vlans"][i]["active"]:
                if(i == 0):
                    continue
                vlan_list.append({
                    "id": i,
                    "name": state["vlans"][i]["name"],
                })
        return {"mgmt": state["mgmt_vlan"], "vlan": vlan_list}

    def _api_vlan(self,query):
        global state
        vlan_id = self._int_param(query, "vid")

        vlan = state["vlans"].get(vlan_id)
        if vlan and vlan["active"]:
            return {
                "name": vlan["name"],
                "members": self.vlanMembers(vlan),
                "tagged_members": vlan["tagged"],
                "untagged_members": vlan["untagged"],
                "pvid": vlan["pvid"]
            }
        return {}

    def vlanMembers(self, vlan):
        member_mask = 0
        for port in vlan["tagged"] + vlan["untagged"]:
            member_mask |= 1 << port

        untagged_mask = 0
        for port in vlan["untagged"]:
            untagged_mask |= 1 << port

        members = member_mask | (untagged_mask << 10)
        return f"0x{members:08x}"

    def _api_l2(self,query):
        idx = self._int_param(query, "idx")
        entries = sorted(l2_entries, key=lambda entry: entry["idx"])
        start = next(
            (n for n, entry in enumerate(entries) if entry["idx"] >= idx),
            len(entries),
        )
        result = []
        for entry in entries[start:start + L2_MAX_TRANSFER]:
            result.append({
                "mac": entry["mac"],
                "vlan": entry["vlan"],
                "type": "l" if entry.get("type") == "l" else "s",
                "port": entry["port"],
                "idx": f"{entry['idx']:04x}",
            })
        return result

    def _api_cmd_log(self):
        global state
        text = "\n".join(state["cmd_history"])
        if state["cmd_history"]:
            text += "\n"
        return text.encode("utf-8"), "text/plain"


    def _api_isolation(self):
        global state
        return [
                {
                    "port": i,
                    "allow": (
                                [ 5, 0 ] if i == 4 else
                                [ x for x in range(1, PORTS + 1) ]
                            )
                }
                for i in range(1, PORTS + 1)
            ]

    def _api_information(self):
        return {
            "ip_address":"192.168.10.247",
            "ip_gateway":"192.168.2.22",
            "ip_netmask":"255.255.255.0",
            "ip_source":"static",
            "mac_address":"1c:2a:a3:23:00:02",
            "sw_ver":"0.1-sim",
            "uptime":f"0x{int(time.time()) - started:08x}",
            "hw_ver":"SWGT024-V2.0",
            "flash_size":"512 KB",
            "pcb_ver":"PCB_SWTG024AS_A_V2_0_1_19650",
            "poe": True
        }

    def _api_debug(self):
        global state
        return {
            "state": state
        }

# Parse the provided .c or .h file to attempt to make the simulator act more like that configuration
def loadMachineConfig(filename):
    global machine_config, PORTS, phys_to_log_port, tx_g, rx_g, tx_b, rx_b
    c_file=filename[:-1] +'c'
    c_content = ""
    with open(c_file, 'r') as file:
        c_content = file.read()

    h_file=filename[:-1] + 'h'
    h_content=""
    with open(h_file, 'r') as file:
        h_content = file.read()

    combined_file_content = h_content+"\n"+c_content

    regexForCArrayLiteral=r"\{\s*\d\s*(?:,\s*\d\s*)*\}"

    patterns = [
        r"\.(isRTL8373)\s*=\s*(\d+)\s*",
        r"\s(MACHINE_CHIPSET)\s+(\S+)\s*",
        r"\.(log_to_phys_port)\s*=\s*("+regexForCArrayLiteral+r")\s*",
        r"\.(phys_to_log_port)\s*=\s*("+regexForCArrayLiteral+r")\s*",
        r"\.(is_sfp)\s*=\s*("+regexForCArrayLiteral+r")\s*",
    ]

    machine_config = { "file": c_file, "header": h_file }

    vprint("Parsing File content:\n--------\n")
    vprint(combined_file_content)
    vprint("-------")

    for pattern in patterns:    
        matches = re.search(pattern, combined_file_content)
        if not matches:
            continue
        bits = matches.groups()
        value = str(bits[1])
        if value[0] == "{":
            value = list(map(int, value[1:-1].split(",")))
        machine_config[bits[0]] = value

    if machine_config["MACHINE_CHIPSET"] == "RTL8372":
        machine_config["min_port"] = 3
    else:
        machine_config["min_port"] = 0
    if machine_config["MACHINE_CHIPSET"] == "RTL8370":
        machine_config["max_port"] = 7
    else:
        machine_config["max_port"] = 8

    if "max_port" in machine_config and "min_port" in machine_config:
        PORTS = int(machine_config["max_port"]) - int(machine_config["min_port"])

    tx_g = [0] * PORTS
    rx_g = [0] * PORTS
    tx_b = [0] * PORTS
    rx_b = [0] * PORTS

    vprint("------------")
    vprint(machine_config)
    vprint("------------")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()

    parser.add_argument("--machine", default=None, help="path to machine.c or .h file to parse (optional)")
    parser.add_argument("--port", default=8081, type=int, help="port to bind to (default 8081)")
    parser.add_argument("--bindaddr", default="127.0.0.1", help="address to bind (default 127.0.0.1)")
    parser.add_argument("--verbose", action="store_true", help="enable verbose output")

    args = parser.parse_args()

    if(args.verbose):
        VERBOSE = True

    if(args.machine is not None):
        vprint("Loading machine configuration:"+args.machine)
        loadMachineConfig(args.machine)

    HOST = args.bindaddr
    PORT = args.port

    print(f"Serving {ROOT} on http://{HOST}:{PORT}")
    try:
        server = ThreadingHTTPServer((HOST, PORT), Handler)
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nExiting")    # Ctrl-C stops the script without a traceback
    finally:
        server.server_close()
