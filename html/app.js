"use strict";
var rtlLang = (function() {
    var s = null;
    try {
        s = localStorage.getItem("rtl_lang");
    } catch (e) {}
    if (s && LANG[s]) return s;
    var b = (navigator.language || "en").slice(0, 2);
    return LANG[b] ? b : "en";
})();

function t(k, v) {
    var s = LANG[rtlLang][k] || LANG.en[k] || k;
    if (v)
        for (var x in v) s = s.split("{" + x + "}").join(v[x]);
    return s;
}

function i18nApply() {
    document.querySelectorAll("[data-i18n]").forEach(function(el) {
        el.textContent = t(el.getAttribute("data-i18n"))
    });
    document.querySelectorAll("[data-i18n-t]").forEach(function(el) {
        el.title = t(el.getAttribute("data-i18n-t"))
    });
    document.querySelectorAll("[data-i18n-p]").forEach(function(el) {
        el.placeholder = t(el.getAttribute("data-i18n-p"))
    });
}

var S = {
    ports: [],
    n: 0,
    sfpSlot: [],
    info: {},
    detail: null,
    tip: null,
    dirty: false,
    prev: null,
    prevT: 0,
    rates: [],
    mtu: [],
};
var $ = function(id) {
    return document.getElementById(id)
};

function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs)
        for (var k in attrs) {
            if (k === "text") e.textContent = attrs[k];
            else if (k === "html") e.innerHTML = attrs[k];
            else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), attrs[k]);
            else e.setAttribute(k, attrs[k]);
        }
    if (kids) kids.forEach(function(c) {
        e.appendChild(c)
    });
    return e;
}

function esc(s) {
    return String(s).replace(/[&<>"]/g, function(c) {
        return {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;"
        } [c]
    })
}

function badge(txt, cls, tip) {
    return '<span class="badge' + (cls ? " " + cls : "") + '"' + (tip ? ' title="' + esc(tip) + '"' : "") + ">" + esc(txt) + (tip ? " 🛈" : "") + "</span>"
}

function linkBadge(p) {
    return !p.enabled ? badge(t("c_off")) : (p.link != "DOWN" ? badge(p.link, "ok") : badge(t("c_down")));
}

function applyTheme() {
    var pref;
    try {
        pref = localStorage.getItem("theme") || "auto";
    } catch (e) {
        pref = "auto";
    }
    var dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    var th = pref;
    if (pref === "auto") th = dark ? "dark" : "light";
    if (pref === "auto-sel") th = dark ? "sel-dark" : "sel-light";
    document.documentElement.dataset.theme = th;
    $("themeSel").value = pref;
}
$("themeSel").addEventListener("change", function() {
    try {
        localStorage.setItem("theme", this.value);
    } catch (e) {}
    applyTheme();
});
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
applyTheme();
$("langSel").value = rtlLang;
$("langSel").addEventListener("change", function() {
    try {
        localStorage.setItem("rtl_lang", this.value);
    } catch (e) {}
    location.reload();
});
i18nApply();

/* The firmware shares one output buffer across connections and delimits
 * responses by closing, so the next request must wait for the previous
 * BODY, not just its headers. */
var _q = Promise.resolve();

function api(path, opts) {
    return new Promise(function(resolve, reject) {
        _q = _q.then(function() {
            opts = opts || {};
            var ctl = ("AbortController" in window) ? new AbortController() : null;
            if (ctl) opts.signal = ctl.signal;
            var to = setTimeout(function() {
                if (ctl) ctl.abort()
            }, opts.timeout || 10000);
            return fetch(path, opts).then(function(r) {
                if (r.status === 401) {
                    clearTimeout(to);
                    location.href = "/login.html";
                    throw new Error("auth");
                }
                return r.text().then(function(body) {
                    clearTimeout(to);
                    resolve({
                        ok: r.ok,
                        status: r.status,
                        body: body
                    });
                });
            }).catch(function(e) {
                clearTimeout(to);
                reject(e)
            });
        });
    });
}

function getJSON(p) {
    return api(p).then(function(r) {
        if (!r.ok) throw new Error(p + " " + r.status);
        return JSON.parse(r.body)
    })
}

function getText(p) {
    return api(p).then(function(r) {
        if (!r.ok) throw new Error(p + " " + r.status);
        return r.body
    })
}

var CONF_CMDS = [
    /^ip\s+(\d{1,3}\.){3}\d{1,3}$/,
    /^ip\s+dhcp$/,
    /^gw\s+(\d{1,3}\.){3}\d{1,3}$/,
    /^netmask\s+(\d{1,3}\.){3}\d{1,3}$/,
    /^syslog\s+(on|off)$/,
    /^syslog\s+ip\s+(\d{1,3}\.){3}\d{1,3}$/,
    /^syslog\s+port\s+\d{1,5}$/,
    /^session\s+\d{1,5}$/,
    /^dns\s+server\s+(\d{1,3}\.){3}\d{1,3}(\s+(\d{1,3}\.){3}\d{1,3})?$/,
    /^ntp\s+(on|off)$/,
    /^ntp\s+server\s+[A-Za-z0-9.-]{1,47}$/,
    /^ntp\s+interval\s+\d{1,4}$/,
    /^ntp\s+timezone\s+[+-]?\d{1,2}(:\d{2})?$/,
    /^ntp\s+dst\s+(off|eu|us)$/,
    /^passwd\s+\S+$/, /^hostname\s+\S{1,23}$/,
    /^vlan\s+\d+\s+(d|mgmt)$/m,
    /^vlan\s+\d+(\s+[a-zA-Z]\w*)?(\s+\d+t?)*$/m,
    /^pvid\s+\d+\s+\d+$/m,
    /^ingress(\s+\d+[tua])+$/, /^ingress\s+[tua]$/,
    /^port\s+\d+\s+(10m|100m|1g|2g5|5g|10g|auto|on|off)(\s+(half|full))?$/,
    /^port\s+\d+\s+name(\s+\S+)?$/,
    /^port\s+\d+\s+cable\s+(none|cat(5|5e|6|6a|7|8)\s+(22|23|24|26|28)\s+(solid|stranded|cca|cca-stranded)|\d{2,3})$/,
    /^port\s+\d+\s+lldp\s+(permit|block)+$/,
    /^poe\s+port\s+\d+\s+(on|off)$/, /^poe\s+global\s+(on|off)$/,
    /^led\s+(on|off)$/, /^led\s+night\s+(([01]?\d|2[0-3]):[0-5]\d\s+([01]?\d|2[0-3]):[0-5]\d|off)$/,
    /^eee\s+(on|off)(\s+\d+)?(\s+(100m|1g|2g5))?$/,
    /^mirror(\s+\d+)(\s+\d+[tr]?)+$/, /^mirror\s+off$/,
    /^lag\s+[1-4](\s+\d+)+$/, /^lag\s+[1-4]\s+d$/,
    /^lag\s+[1-4]\s+lacp(\s+\d+)+$/,
    /^lag\s+[1-4]\s+lacp\s+off$/,
    /^laghash\s+[1-4](\s+\w+)+$/,
    /^isolate\s+\d+(\s+(off|\d+))+$/,
    /^stp\s+(on|off)$/, /^stp\s+(prio|hello|maxage|fwd|txhold)\s+\d+$/,
    /^stp\s+version\s+(rstp|stp)$/,
    /^stp\s+pathcost\s+(long|short)$/,
    /^stp\s+bpdu\s+(filter|flood)$/,
    /^stp\s+(port\s+\d+|lag\s+[1-4])\s+(on|off)$/,
    /^stp\s+(port\s+\d+|lag\s+[1-4])\s+edge\s+(on|off|auto)$/,
    /^stp\s+(port\s+\d+|lag\s+[1-4])\s+cost\s+\d+$/,
    /^stp\s+(port\s+\d+|lag\s+[1-4])\s+prio\s+\d+$/,
    /^stp\s+(port\s+\d+|lag\s+[1-4])\s+guard\s+(none|bpdu|root)$/,
    /^stp\s+(port\s+\d+|lag\s+[1-4])\s+filter\s+(on|off)$/,
    /^stp\s+(port\s+\d+|lag\s+[1-4])\s+p2p\s+(auto|on|off)$/,
    /^igmp\s+(on|off)$/,
    /^mtu\s+\d+\s+\d+$/,
    /^lldp\s+(on|off)$/,
    /^bw\s+(in|out)\s+\d+\s+\S+$/,
    /^storm\s+\d+\s+(bcast|mcast|ucast|umcast)\s+(off|\d+\s+(pps|kbps))$/,
    /^rldp\s+(on|off)$/,
    /^rldp\s+\d{1,2}\s+(on|off)$/,
];

function isConfCmd(line) {
    for (var i = 0; i < CONF_CMDS.length; i++)
        if (CONF_CMDS[i].test(line)) return true;
    return false;
}

function setDirty(d) {
    S.dirty = d;
    $("dirty").classList.toggle("show", d);
    $("saveBtn").classList.toggle("pri", d);
}

/* A command that keeps the switch busy for longer than the 10 s every other
 * request gets (poe load: up to about 12 s) passes its own timeout in ms. */
function postCmd(cmd, quiet, timeout) {
    return api("/cmd", {
        method: "POST",
        body: cmd,
        timeout: timeout
    }).then(function(r) {
        if (!r.ok) throw new Error(((r.body || "").split("\n")[0]) || t("t_rejected", {
            c: cmd
        }));
        if (cmd.split("\n").some(function(l) {
                return isConfCmd(l.trim())
            })) setDirty(true);
        if (!quiet) toast(t("t_applied", {
            c: cmd
        }), "ok");
        return r;
    }, function(e) {
        toast(e.message || t("t_failed", {
            c: cmd
        }), "err");
        throw e;
    });
}

function postCmds(list) {
    var p = Promise.resolve();
    list.forEach(function(c) {
        p = p.then(function() {
            return postCmd(c, true)
        })
    });
    return p.then(function() {
        toast(t("t_cmds", {
            n: list.length
        }), "ok")
    });
}

function toast(msg, cls) {
    var el = h("div", {
        class: "toast " + (cls || ""),
        text: msg
    });
    $("toasts").appendChild(el);
    setTimeout(function() {
        el.style.opacity = "0";
        el.style.transition = "opacity .3s";
    }, 3400);
    setTimeout(function() {
        el.remove()
    }, 3800);
}

function modal(title, bodyEl, buttons) {
    S.detail = null;
    portTip(); // Hide if open
    $("mtitle").textContent = title;
    var b = $("mbody");
    b.innerHTML = "";
    b.appendChild(bodyEl);
    var f = $("mfoot");
    f.innerHTML = "";
    (buttons || []).forEach(function(bt) {
        f.appendChild(bt)
    });
    $("mback").classList.add("show");
}

function closeModal() {
    S.detail = null;
    if (ctrPoll) ctrPoll.stop();
    $("mback").classList.remove("show")
}
$("mx").addEventListener("click", closeModal);
$("mback").addEventListener("click", function(e) {
    if (e.target === this) closeModal()
});

function confirmModal(title, detail, onok) {
    var b = h("div");
    if (detail) b.appendChild(h("p", {
        class: "small",
        text: detail
    }));
    modal(title, b, [
        h("button", {
            class: "ctl",
            text: t("c_cancel"),
            onclick: closeModal
        }),
        h("button", {
            class: "ctl pri",
            text: t("c_confirm"),
            onclick: function() {
                closeModal();
                onok()
            }
        }),
    ]);
}

var TABS = [{
        id: "dash",
        icon: "M3 13h4v8H3zM10 8h4v13h-4zM17 3h4v18h-4z"
    },
    {
        id: "ports",
        icon: "M2 7h20v10H2zM6 11v2M10 11v2M14 11v2M18 11v2"
    },
    {
        id: "poe",
        icon: "M9 2v5M15 2v5M6 7h12v4a6 6 0 01-12 0zM12 17v5"
    },
    {
        id: "stp",
        icon: "M12 3v5M12 8L5 13v8M12 8l7 5v8M2 21h20"
    },
    {
        id: "stats",
        icon: "M4 20V10M10 20V4M16 20v-7M22 20H2"
    },
    {
        id: "vlan",
        icon: "M12 3v6M12 9l-7 5M12 9l7 5M5 14v5M19 14v5M3 21h4M17 21h4"
    },
    {
        id: "l2",
        icon: "M4 5h16M4 12h16M4 19h10"
    },
    {
        id: "mirror",
        icon: "M12 3v18M7 8l-4 4 4 4M17 8l4 4-4 4"
    },
    {
        id: "isolate",
        icon: "M4 4h6v6H4zM14 14h6v6h-6zM14 4h6v6h-6zM4 14h6v6H4z"
    },
    {
        id: "lag",
        icon: "M7 8a4 4 0 100 8h3M17 8a4 4 0 110 8h-3M9 12h6"
    },
    {
        id: "lldp",
        icon: "M11 12a1 1 0 002 0 1 1 0 00-2 0M8.5 8.5a5 5 0 000 7M15.5 8.5a5 5 0 010 7M5.6 5.6a9 9 0 000 12.8M18.4 5.6a9 9 0 010 12.8"
    },
    {
        id: "eee",
        icon: "M13 2L4 14h6l-1 8 9-12h-6z"
    },
    {
        id: "bw",
        icon: "M4 18a8 8 0 0116 0M12 18l4-6"
    },
    {
        id: "system",
        icon: "M12 8a4 4 0 100 8 4 4 0 000-8zM4 12h2M18 12h2M12 4v2M12 18v2M6 6l1.5 1.5M16.5 16.5L18 18M18 6l-1.5 1.5M7.5 16.5L6 18"
    },
    {
        id: "fw",
        icon: "M12 3v12M8 11l4 4 4-4M4 19h16"
    },
];
var curTab = "dash";
var tabHooks = {};

function showTab(id) {
    var old = tabHooks[curTab];
    if (old && old.leave) old.leave();
    curTab = id;
    TABS.forEach(function(tb) {
        $("tab-" + tb.id).classList.toggle("act", tb.id === id);
        $("nv-" + tb.id).classList.toggle("act", tb.id === id);
    });
    $("ttitle").textContent = t("nav_" + id);
    $("nav").classList.remove("open");
    if (location.hash !== "#" + id) history.replaceState(null, "", "#" + id);
    var hk = tabHooks[id];
    if (hk && hk.enter) hk.enter();
}
TABS.forEach(function(tb) {
    $("navlist").appendChild(h("li", {
        id: "nv-" + tb.id,
        onclick: function() {
            showTab(tb.id)
        }
    }, [
        h("span", {
            html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="2"><path d="' + tb.icon + '"/></svg>'
        }),
        h("span", {
            text: t("nav_" + tb.id)
        }),
    ]));
});
// shown by renderInfo() once information.json says the build has PoE
$("nv-poe").style.display = "none";
$("burger").addEventListener("click", function() {
    $("nav").classList.toggle("open")
});

$("nav-overlay").addEventListener("click", function() {
    $("nav").classList.remove("open");
    $("burger").focus();
});

var IDLE_STOP_MS = 600000,
    lastInput = Date.now();
["mousemove", "mousedown", "keydown", "touchstart", "wheel"].forEach(function(ev) {
    addEventListener(ev, function() {
        lastInput = Date.now()
    }, {
        passive: true
    });
});

function Poller(fn, ms) {
    this.fn = fn;
    this.ms = ms;
    this.on = false;
    this.t = null
}
Poller.prototype.start = function() {
    if (this.on) return;
    this.on = true;
    this.gen = (this.gen || 0) + 1;
    this.tick(this.gen)
};
Poller.prototype.stop = function() {
    this.on = false;
    clearTimeout(this.t)
};
Poller.prototype.tick = function(gen) {
    var self = this;
    if (!self.on || gen !== self.gen) return;
    var quiet = document.hidden || Date.now() - lastInput > IDLE_STOP_MS;
    var run = quiet ? Promise.resolve() : Promise.resolve().then(self.fn).catch(function() {});
    run.then(function() {
        if (self.on && gen === self.gen) self.t = setTimeout(function() {
            self.tick(gen)
        }, self.ms);
    });
};

function byPort(a) {
    return a.sort(function(x, y) {
        return x.port - y.port
    })
}

function pollStatus() {
    return Promise.all([
        getJSON("/ports.json"),
        getJSON("/traffic.json")
    ]).then(function([s,t]) {
        byPort(s);
        byPort(t);
        s = s.map((item,i) => ({ ...item, ...t[i]}));
        S.ports = s;
        var now = Date.now();
        if (!S.n) {
            S.n = s.length;
            var slot = 0;
            s.forEach(function(p) {
                if (p.isSFP) {
                    slot++;
                    S.sfpSlot[p.port - 1] = slot;
                }
            });
            buildStrip();
        }
        if (S.prev) {
            var dt = (now - S.prevT) / 1000;
            if (dt > 0.2) s.forEach(function(p, i) {
                var q = S.prev[i];
                if (q) S.rates[p.port - 1] = {
                    tx: Number(BigInt(p.txG) - BigInt(q.txG)) / dt,
                    rx: Number(BigInt(p.rxG) - BigInt(q.rxG)) / dt,
                };
            });
        }
        S.prev = s;
        S.prevT = now;
        updateStrip();
        var hk = tabHooks[curTab];
        if (hk && hk.status) hk.status();
    });
}
var statusPoller = new Poller(pollStatus, 2500);
statusPoller.start();

function needPorts(fn) {
    if (S.n) return fn();
    pollStatus().then(fn).catch(function() {});
}

function fmtPps(v) {
    if (v == null) return "-";
    if (v >= 1e6) return (v / 1e6).toFixed(1) + " M";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + " k";
    return Math.round(v);
}

function portLabel(p) {
    return p.name ? p.port + " " + p.name : String(p.port)
}

function portTip(i) {
    S.tip = (typeof i === "number" && S.detail == null && S.ports[i]) ? i : null;
    var tip = $("ptip");
    tip.classList.toggle("show", S.tip != null);
    if (S.tip == null) return;
    tip.innerHTML = "";
    tip.appendChild(detailTable(S.ports[S.tip]));
    var r = $("pp" + S.tip).getBoundingClientRect();
    var left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + (r.width - tip.offsetWidth) / 2));
    tip.style.top = (r.bottom + 8) + "px";
    tip.style.left = left + "px";
    tip.style.setProperty("--ax", (r.left + r.width / 2 - left) + "px");
}
["scroll", "resize"].forEach(function(ev) {
    addEventListener(ev, portTip, {
        passive: true,
        capture: true
    })
});

function buildStrip() {
    var st = $("strip");
    st.innerHTML = "";
    for (var i = 0; i < S.n; i++)(function(i) {
        var p = S.ports[i] || {};
        st.appendChild(h("div", {
            class: "port" + (p.isSFP ? " sfp" : ""),
            id: "pp" + i,
            onclick: function() {
                portDetail(i)
            },
            onpointerenter: function(e) {
                // Don't momentarily flash the modal when tapping via touchscreen
                if (e.pointerType !== "touch") portTip(i)
            },
            onpointerleave: portTip
        }, [
            h("span", {
                class: "pn",
                text: String(i + 1)
            }),
            h("i", {
                class: "jack"
            }),
            h("span", {
                class: "ps",
                id: "ppl" + i,
                text: "..."
            }),
        ]));
    })(i);
}

function updateStrip() {
    S.ports.forEach(function(p) {
        var i = p.port - 1,
            el = $("pp" + i),
            lb = $("ppl" + i);
        if (!el) return;
        el.classList.toggle("dis", !p.enabled);
        var up = p.enabled && p.link != "DOWN";
        el.classList.toggle("up", !!up);
        if (up) el.style.setProperty("--pc", "var(" + "--s" + p.link.replace(/\-[HF]D$/,"").replace("2.5G","2G5").toLowerCase() + ")");
        lb.textContent = !p.enabled ? t("c_off") : (p.link != "DOWN" ? p.link : t("c_down"));
    });
    if (S.tip != null) portTip(S.tip);
    if (S.detail != null) {
        var b = $("mbody");
        b.innerHTML = "";
        b.appendChild(detailTable(S.ports[S.detail]));
    }
}

function pU16(v) {
    return parseInt(v, 16) & 0xffff
}

function pI16(v) {
    var x = parseInt(v, 16),
        n = x & 0x7fff;
    return (x & 0x8000) ? n - 0x8000 : n
}

function calSO(val, cal) {
    if (typeof cal !== "string") return val;
    if (cal.slice(0, 2) === "0x") cal = cal.slice(2);
    if (cal.length !== 8) return val;
    return (pU16(cal.slice(0, 4)) / 256) * val + pI16(cal.slice(4, 8));
}

function calRx(val, cal) {
    if (typeof cal !== "string") return val;
    if (cal.slice(0, 2) === "0x") cal = cal.slice(2);
    if (cal.length !== 40) return val;
    var b = cal.match(/.{2}/g).map(function(x) {
        return parseInt(x, 16)
    });
    var v = new DataView(new Uint8Array(b).buffer);
    return v.getFloat32(0) * Math.pow(val, 4) + v.getFloat32(4) * Math.pow(val, 3) +
        v.getFloat32(8) * Math.pow(val, 2) + v.getFloat32(12) * val + v.getFloat32(16);
}

function dBm(mw) {
    return 10 * Math.log10(Math.max(mw, 1e-4))
}

function portRows(p) {
    var rows = [
        [t("c_port"), String(p.port)],
        [t("c_type"), p.isSFP ? "SFP" : "RJ45"]
    ];
    if (p.name) rows.push([t("c_name"), p.name]);
    rows.push([t("p_state"), !p.enabled ? t("p_disabled") : (p.link != "DOWN" ? t("p_up") + " " + p.link : t("c_down"))]);
    rows.push([t("st_txg"), BigInt(p.txG) + " " + t("p_pkts")]);
    rows.push([t("st_txb"), BigInt(p.txB) + " " + t("p_pkts")]);
    rows.push([t("st_rxg"), BigInt(p.rxG) + " " + t("p_pkts")]);
    rows.push([t("st_rxb"), BigInt(p.rxB) + " " + t("p_pkts")]);
    if (p.isSFP) {
        if (p.sfp_vendor) rows.push([t("p_module"), [p.sfp_vendor, p.sfp_model, p.sfp_serial].filter(Boolean).join(" / ")]);
        var ext = p.sfp_options & 0x40;
        if (ext) {
            var tx = calSO(pU16(p.sfp_txpower), p.sfp_txpower_cal) / 10000;
            var rx = calRx(pU16(p.sfp_rxpower), p.sfp_rxpower_cal) / 10000;
            rows.push([t("p_temp"), (calSO(pI16(p.sfp_temp), p.sfp_temp_cal) / 256).toFixed(1) + " \u00b0C"]);
            rows.push([t("p_vcc"), (calSO(pU16(p.sfp_vcc), p.sfp_vcc_cal) / 10000).toFixed(2) + " V"]);
            rows.push([t("p_txbias"), (calSO(pU16(p.sfp_txbias), p.sfp_txbias_cal) / 500).toFixed(1) + " mA"]);
            rows.push([t("p_txpower"), tx.toFixed(3) + " mW / " + dBm(tx).toFixed(2) + " dBm"]);
            rows.push([t("p_rxpower"), rx.toFixed(3) + " mW / " + dBm(rx).toFixed(2) + " dBm"]);
            rows.push([t("p_txfault"), t((Number(p.sfp_state) & 0x4) ? "c_yes" : "c_no")]);
            rows.push([t("p_txdis"), t((Number(p.sfp_state) & 0x80) ? "c_yes" : "c_no")]);
        }
        var losPin = (p.sfp_los != null) ? !!Number(p.sfp_los) : null;
        var losMod = ext ? !!(Number(p.sfp_state) & 0x2) : null;
        if (losPin != null || losMod != null) {
            var v = (losMod != null && losPin != null && losMod !== losPin) ?
                ("pin=" + losPin + " mod=" + losMod + " !") : t((losMod != null ? losMod : losPin) ? "c_yes" : "c_no");
            rows.push([t("p_rxlos"), v]);
        }
    } else if (p.adv) {
        rows.push([t("p_adv"), p.adv.join(", ").replaceAll("-HD"," " + t("c_half")).replaceAll("-FD"," " + t("c_full")) || "-"]);
    }
    return rows;
}

function detailTable(p) {
    var tb = h("table", { class: "t" });
    portRows(p).forEach(function(r) {
        tb.appendChild(h("tr", null, [h("td", { class: "mut", text: r[0] }), h("td", { text: r[1] })]));
    });
    return tb;
}

function portDetail(i) {
    if (!S.ports[i]) return;
    modal(t("c_port") + " " + (i + 1), detailTable(S.ports[i]));
    S.detail = i;
}

/* "0x00015180" seconds -> "1 d 00:00:00" in the page language */
function fmtUptime(hex) {
    var s = parseInt(hex, 16);

    function p(n) {
        return String(n).padStart(2, "0");
    }
    var t3 = p(Math.floor(s / 3600) % 24) + ":" + p(Math.floor(s / 60) % 60) + ":" + p(s % 60),
        d = Math.floor(s / 86400);
    return d ? t("i_uptime_d", {
        d: d,
        t: t3
    }) : t3;
}

function renderInfo() {
    var m = [
        ["i_host", "hostname"],
        ["i_ip", "ip_address"],
        ["i_mask", "ip_netmask"],
        ["i_gw", "ip_gateway"],
        ["i_mac", "mac_address"],
        ["i_fw", "sw_ver"],
        ["i_built", "build_date"],
        ["i_uptime", "uptime"],
        ["i_hw", "hw_ver"],
        ["i_pcb", "pcb_ver"],
        ["i_temp", "chip_temp"],
        ["i_flash", "flash_size"],
        ["i_syslog", "syslog_server"]
    ];
    var tb = $("sysinfo");
    tb.innerHTML = "";
    m.forEach(function(r) {
        var v = S.info[r[1]];
        if (r[1] === "uptime") v = fmtUptime(v);
        if (v == null || v === "") return;
        tb.appendChild(h("tr", null, [h("td", {
            class: "mut",
            text: t(r[0])
        }), h("td", {
            class: "mono",
            text: String(v)
        })]));
    });
    if (S.info.hostname) {
        $("brandname").textContent = $("brandname").title = document.title = S.info.hostname;
        // Remembered per switch (each has its own origin) for the login page tab
        try {
            localStorage.setItem("rtl_host", S.info.hostname);
        } catch (e) {}
    }
    if (S.info.sw_ver) $("fver").textContent = "RTLPlayground " + S.info.sw_ver;
    // information.json says "poe": true only in a build that serves /poe.json
    $("nv-poe").style.display = S.info.poe ? "" : "none";
    if (!S.info.poe && curTab === "poe") showTab("dash");
}

function pollInfo() {
    return getJSON("/information.json").then(function(j) {
        S.info = j;
        renderInfo()
    });
}

function dashStatus() {
    var tb = $("traffic").tBodies[0];
    if (tb.rows.length !== S.n) {
        tb.innerHTML = "";
        for (var i = 0; i < S.n; i++) {
            var tr = tb.insertRow();
            for (var c = 0; c < 6; c++) tr.insertCell().className = c >= 2 ? "num" : "";
        }
    }
    S.ports.forEach(function(p) {
        var r = tb.rows[p.port - 1];
        if (!r) return;
        var rt = S.rates[p.port - 1];
        r.cells[0].textContent = portLabel(p);
        r.cells[1].innerHTML = linkBadge(p);
        r.cells[2].textContent = rt ? fmtPps(rt.tx) : "-";
        r.cells[3].textContent = rt ? fmtPps(rt.rx) : "-";
        r.cells[4].textContent = BigInt(p.txB).toString();
        r.cells[5].textContent = BigInt(p.rxB).toString();
    });
}
tabHooks.dash = {
    enter: function() {
        pollInfo().catch(function() {})
    },
    status: dashStatus,
};

var SPEEDS = [
    ["auto", "c_auto"],
    ["2g5", "2.5G"],
    ["1g", "1G"],
    ["100m full", "100M full"],
    ["100m half", "100M half"],
    ["10m full", "10M full"],
    ["10m half", "10M half"]
];
var SFPRATES = [
    ["auto", "c_auto"],
    ["10g", "10G"],
    ["2g5", "2.5G"],
    ["1g", "1G"],
    ["100m", "100M"]
];

// Map adv strings to dropdown values for forced speed detection
var SPEED_MAP = {
    "2.5G": "2g5",
    "1G": "1g",
    "100M-FD": "100m full",
    "100M-HD": "100m half",
    "10M-FD": "10m full",
    "10M-HD": "10m half"
};

/* Cable type (`port <n> cable <category> <awg> <conductor>`, rtl837x_cabletest.h):
 * from wire size and conductor the switch works out the cable's loss and
 * corrects its length from signal loss for it. /ports.json gives "cable", the
 * loss in % of 24 AWG solid copper, and "cableType": category + 1 in bits 7-5,
 * wire size in bits 4-2, conductor in bits 1-0 (0 = not set, or a loss set on
 * the console). */
var CABLE_CATS = ["cat5", "cat5e", "cat6", "cat6a", "cat7", "cat8"],
    CABLE_CAT_LABEL = ["Cat5", "Cat5e", "Cat6", "Cat6a", "Cat7", "Cat8"],
    CABLE_CAT_AWG = [2, 2, 1, 1, 1, 0], // usual wire size: 24 AWG for Cat5/5e, 23 for Cat6/6a/7, 22 for Cat8
    CABLE_AWG = [22, 23, 24, 26, 28],
    CABLE_AWG_LOSS = [79, 89, 100, 126, 159],
    CABLE_BUILDS = ["solid", "stranded", "cca", "cca-stranded"];

/* As the switch works it out: stranded and CCA each 1.2 times */
function cableLoss(g, b) {
    var l = CABLE_AWG_LOSS[g];
    if (b & 1) l = Math.floor((l * 120 + 50) / 100);
    if (b & 2) l = Math.floor((l * 120 + 50) / 100);
    return l;
}

function cableText(p) {
    var c = p.cableType || 0;
    if (c) return CABLE_CAT_LABEL[(c >> 5) - 1] + " " + CABLE_AWG[(c >> 2) & 7] + " AWG " + t("cab_b" + (c & 3) + "_s");
    return p.cable && p.cable !== 100 ? t("pt_cab_custom", {
        n: p.cable
    }) : t("pt_cab_none");
}

/* The Cable button: category and wire size, the conductor small underneath. */
function cableLabel(btn, p) {
    var c = p.cableType || 0;
    btn.textContent = "";
    btn.title = cableText(p) + "\n" + t("pt_cab_tip");
    if (!c) {
        btn.textContent = cableText(p);
        return;
    }
    btn.appendChild(document.createTextNode(CABLE_CAT_LABEL[(c >> 5) - 1] + " · " + CABLE_AWG[(c >> 2) & 7] + " AWG"));
    btn.appendChild(h("small", {
        text: t("cab_b" + (c & 3) + "_s")
    }));
}

/* The cable type whose loss is closest to pct, in % of 24 AWG solid copper:
 * {g, b}, wire size and conductor indexes. Copper first; CCA only when no
 * copper cable comes within 10%. */
function cableSuggest(pct) {
    var best = null;
    [[0, 1], [2, 3]].some(function(builds) {
        CABLE_AWG.forEach(function(a, g) {
            builds.forEach(function(b) {
                var d = Math.abs(cableLoss(g, b) - pct);
                if (!best || d < best.d) best = {
                    g: g,
                    b: b,
                    d: d
                };
            });
        });
        return best.d <= 0.1 * pct;
    });
    return best;
}

/* The port's cable type dialog. hint: {far, pct} when the length from signal
 * loss disagrees with the far end the cable test found, which preselects the
 * closest type and offers to match the cable test exactly. */
function cableDialog(i, hint) {
    var p = S.ports[i],
        c = p.cableType || 0,
        lk = LC[p.port] && LC[p.port].kv,
        sg = hint && cableSuggest(hint.pct);
    if (sg) c = (c ? c & 0xe0 : 2 << 5) | (sg.g << 2) | sg.b;

    function sel(opts, v) {
        var s = h("select", {
            class: "in"
        });
        opts.forEach(function(o, k) {
            s.appendChild(h("option", {
                value: String(k),
                text: o
            }));
        });
        s.value = String(v);
        return s;
    }

    function field(label, el) {
        return h("p", null, [h("label", {
            class: "row"
        }, [h("span", {
            class: "lb",
            text: label
        }), el])]);
    }
    var cat = sel(CABLE_CAT_LABEL, c ? (c >> 5) - 1 : 1),
        awg = sel(CABLE_AWG.map(function(a) {
            return a + " AWG – " + t("cab_g" + a)
        }), c ? (c >> 2) & 7 : 2),
        bld = sel([0, 1, 2, 3].map(function(k) {
            return t("cab_b" + k)
        }), c ? c & 3 : 0),
        info = h("p", {
            class: "small mut"
        });

    function show() {
        var loss = cableLoss(+awg.value, +bld.value);
        info.textContent = t("cab_factor", {
            f: (loss / 100).toFixed(2)
        }) + (+bld.value & 2 ? " " + t("cab_cca_note") : "") + (lk && lk.raw ? " " + t("cab_len", {
            m: Math.round(lk.raw * 100 / loss)
        }) : "");
    }
    cat.onchange = function() {
        awg.value = String(CABLE_CAT_AWG[+cat.value]);
        show();
    };
    awg.onchange = bld.onchange = show;
    show();
    var top = hint ? h("p", {
        class: "small",
        text: ctLenOff(p.port, lk, hint) + " " + t("cab_hint")
    }) : null;
    modal(t("cab_title", {
        p: p.port
    }), h("div", null, [top, field(t("cab_cat"), cat), field(t("cab_awg"), awg), field(t("cab_build"), bld), info].filter(Boolean)), [
        h("button", {
            class: "ctl",
            text: t("cab_clear"),
            onclick: function() {
                cableSend(i, "none", 0, 100);
            }
        }),
        hint ? h("button", {
            class: "ctl",
            text: t("cab_exact", {
                f: hint.pct
            }),
            onclick: function() {
                cableSend(i, String(hint.pct), 0, hint.pct);
            }
        }) : null,
        h("button", {
            class: "ctl",
            text: t("c_cancel"),
            onclick: closeModal
        }),
        h("button", {
            class: "ctl pri",
            text: t("cab_save"),
            onclick: function() {
                var k = +cat.value,
                    g = +awg.value,
                    b = +bld.value;
                cableSend(i, CABLE_CATS[k] + " " + CABLE_AWG[g] + " " + CABLE_BUILDS[b], ((k + 1) << 5) | (g << 2) | b, cableLoss(g, b));
            }
        })
    ].filter(Boolean));
}

function cableSend(i, arg, type, loss) {
    var p = S.ports[i];
    closeModal();
    return postCmd("port " + p.port + " cable " + arg).then(function() {
        p.cableType = type;
        p.cable = loss;
        cableLabel($("pcab" + i), p);
        // the length from signal loss follows the new cable without a new check
        var k = LC[p.port] && LC[p.port].kv;
        if (k && k.raw) {
            k.len = Math.round(k.raw * 100 / (loss || 100));
            ctRows();
        }
        return true;
    }).catch(function() {
        return false;
    });
}

function speedLabel(s) {
    if (s === "c_auto") return t("c_auto");
    return s.replace(" full", " " + t("c_full")).replace(" half", " " + t("c_half"));
}

function buildPorts() {
    var tb = $("ptable").tBodies[0];
    if (tb.rows.length || !S.n) return;
    S.ports.forEach(function(p) {
        var i = p.port - 1;
        var spd = h("select", {
            class: "in",
            id: "pspd" + i
        });
        (p.isSFP ? SFPRATES : SPEEDS).forEach(function(o) {
            spd.appendChild(h("option", {
                value: o[0],
                text: speedLabel(o[1])
            }));
        });
        var tr = tb.insertRow();
        tr.insertCell().textContent = p.port + (p.isSFP ? " (SFP)" : "");
        tr.insertCell().appendChild(h("input", {
            class: "in",
            id: "pname" + i,
            size: "9",
            maxlength: "15",
            value: p.name || "",
            placeholder: "-"
        }));
        tr.insertCell().id = "plink" + i;
        var mc = tr.insertCell();
        mc.id = "pmac" + i;
        mc.className = "mono";
        mc.textContent = "-";
        tr.insertCell().appendChild(spd);
        var cc = tr.insertCell();
        if (p.cable) {
            var cb = h("button", {
                class: "ctl cab",
                id: "pcab" + i,
                onclick: function() {
                    cableDialog(i)
                }
            });
            cableLabel(cb, p);
            cc.appendChild(cb);
        } else cc.textContent = "—";
        var sw = h("label", {
            class: "switch"
        }, [h("input", {
            type: "checkbox",
            id: "pen" + i
        }), h("i")]);
        sw.firstChild.checked = p.enabled;
        tr.insertCell().appendChild(sw);
        tr.insertCell().appendChild(h("input", {
            class: "in sm",
            id: "pmtu" + i,
            type: "number",
            min: "64",
            max: "16383",
            value: parseInt(p.mtu, 16),
        }));
        tr.insertCell().appendChild(h("button", {
            class: "ctl",
            text: t("c_apply"),
            onclick: function() {
                applyPort(i)
            }
        }));
        S.mtu[i] = parseInt(p.mtu, 16);
    });
}

function portsStatus() {
    buildPorts();
    S.ports.forEach(function(p) {
        var i = p.port - 1,
            el = $("plink" + i);
        var mc = $("pmac" + i);
        if (mc) mc.textContent = parseInt(p.macs, 16) & 0x1fff;
        if (el) el.innerHTML = linkBadge(p);
        var sel = $("pspd" + i),
            v = p.isSFP ? 0 : (p.adv && p.adv.length === 1 ? SPEED_MAP[p.adv[0]] : "auto");
        if (sel && v && document.activeElement !== sel) sel.value = v;
        var cab = $("pcab" + i);
        if (cab && p.cable) cableLabel(cab, p);
        ctRow(p);
    });
}

function applyPort(i) {
    var p = S.ports[i],
        cmds = [];
    var name = $("pname" + i).value.trim();
    var en = $("pen" + i).checked;
    var spd = $("pspd" + i).value;
    var mtu = parseInt($("pmtu" + i).value, 10);
    var oldName = p.name || "";
    if (name !== oldName) {
        if (name && !/^\S{1,15}$/.test(name)) {
            toast(t("pt_name_err"), "err");
            return;
        }
        cmds.push("port " + p.port + " name" + (name ? " " + name : ""));
    }
    if (!en) cmds.push("port " + p.port + " off");
    else if (p.isSFP) {
        if (!p.enabled) cmds.push("port " + p.port + " on");
        cmds.push("sfp " + S.sfpSlot[i] + " " + spd);
    } else cmds.push("port " + p.port + " " + spd);
    if (mtu && mtu !== S.mtu[i]) {
        if (mtu < 64 || mtu > 16383) {
            toast(t("pt_mtu_err"), "err");
            return;
        }
        cmds.push("mtu " + p.port + " " + mtu);
    }
    postCmds(cmds).catch(function() {});
}
var lldpTipT = 0;

function portsLldp() {
    lldpTipT = Date.now();
    return getJSON("/lldp.json").then(function(s) {
        var tip = {};
        (s.neighbors || []).forEach(function(n) {
            tip[n.port] = (tip[n.port] ? tip[n.port] + "\n" : "") + (n.sysName || n.chassis) + " (" + n.portId + ")";
        });
        S.ports.forEach(function(p) {
            var el = $("plink" + (p.portNum - 1));
            if (el) el.title = tip[p.portNum] ? "LLDP: " + tip[p.portNum] : "";
        });
    }).catch(function() {});
}
/* Cable test: `port <n> cabletest` starts it (the firmware silences the link
 * for 1 s, then measures), `port <n> cabletest show` prints "Cable test
 * running" until the result is there:
 *   Cable test port 3 / Pair A: ok / Pair B: open at 12.5 m / ...
 * The firmware prints English; the lines are parsed here and shown
 * translated. RJ45 ports only. */
var CT_RESULTS = [
    [/^ok( at |$)/, "ct_ok"],
    [/^open at /, "ct_open"],
    [/^short to another pair at /, "ct_cross"],
    [/^short at /, "ct_short"],
    [/^impedance mismatch at /, "ct_mismatch"],
];

/* Cable test results by port, kept while the page is open:
 * {pairs: {A: {key, m}, ...}, pd, link, when, err, busy} */
var CT = {},
    ctBusy = false;
/* Link check results by port: {cls, text, lines, busy} */
var LC = {},
    lcBusy = false;
/* Ports whose details are open */
var CT_OPEN = {};

/* `port <n> cabletest show` text -> {A: {key, m}, ...}, null without pairs */
function ctParse(txt) {
    var res = null;
    txt.split("\n").forEach(function(l) {
        var m = l.match(/^Pair ([A-D]): (.+)$/);
        if (!m) return;
        var key = "ct_unknown";
        CT_RESULTS.forEach(function(r) {
            if (key === "ct_unknown" && r[0].test(m[2])) key = r[1];
        });
        var d = m[2].match(/at ([\d.]+) m$/);
        res = res || {};
        res[m[1]] = {
            key: key,
            m: d ? parseFloat(d[1]) : NaN
        };
    });
    return res;
}

/* The link before the test, as the switch recorded it: "100M", "DOWN", or
 * undefined from a switch that does not say */
function ctLinkBefore(txt) {
    if (/^No link before the test/m.test(txt)) return "DOWN";
    var m = txt.match(/^Linked at (\S+) before the test/m);
    return m ? m[1] : undefined;
}

/* "Tested yyyy-mm-dd hh:mm:ss" from the switch's clock, without the seconds */
function ctWhen(txt) {
    var m = txt.match(/^Tested (\d{4}-\d\d-\d\d \d\d:\d\d)/m);
    return m ? m[1] : "";
}

function ctStamp(d) {
    function p2(n) {
        return ("0" + n).slice(-2)
    }
    return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()) + " " +
        p2(d.getHours()) + ":" + p2(d.getMinutes());
}

/* How far apart two pairs may read and still end at the same place: pairs
 * are twisted at different rates, so their copper differs in length by a few
 * percent of the run (the cabling standards allow a delay skew of 45 ns per
 * 100 m, about 9 m). The larger of 2 m and 5% of the distance. */
function ctSamePlace(a, b) {
    return Math.abs(a - b) <= Math.max(2, 0.05 * Math.max(a, b));
}

/* C and D both short within their pair at the same distance, on a port that
 * powered a device over a 10 or 100 Mbit link before the test. A 10/100 PoE
 * device joins the two wires of each spare pair at its power input, which
 * reads like this; the pairs still show as Short, only amber, with a note,
 * because a real short reads the same. */
function ctPoeLike(r) {
    var c = r.pairs.C,
        d = r.pairs.D;
    return !!(r.pd && /^10{1,2}M/.test(r.link || "") && c && d &&
        c.key === "ct_short" && d.key === "ct_short" && ctSamePlace(c.m, d.m));
}

/* Within this distance the test cannot tell a fault from the switch's own
 * socket: with nothing plugged in, ports read open at 0.5 m and shorts or
 * mismatches up to 2.9 m on the other pairs. */
var CT_NEAR_M = 3.5;

/* No link: as it was at the test, else as it is now */
function ctNoLink(r, p) {
    return (r.link !== undefined ? r.link : p && p.link) === "DOWN";
}

/* No link, and every pair a fault within CT_NEAR_M: what an empty port
 * reads. */
function ctEmpty(r, p) {
    return ctNoLink(r, p) && ["A", "B", "C", "D"].every(function(x) {
        var y = r.pairs[x];
        return y && y.key !== "ct_ok" && !(y.m > CT_NEAR_M);
    });
}

/* No link, and every pair open at the same place: a whole cable with nothing
 * connected at its far end, not a fault. */
function ctDisc(r, p) {
    var m = ["A", "B", "C", "D"].map(function(x) {
        var y = r.pairs[x];
        return y && y.key === "ct_open" ? y.m : NaN;
    });
    if (!ctNoLink(r, p) || m.some(isNaN)) return false;
    return ctSamePlace(Math.min.apply(null, m), Math.max.apply(null, m));
}

/* No link, A and B open and C and D short, all four at the same place beyond
 * CT_NEAR_M: a whole cable to a device that does not answer, as a 10/100 PoE
 * device without power reads (it joins C and D at its power input). Shown
 * grey, not as a fault, with a note saying when it would be one. */
function ctNoAnswer(r, p) {
    if (!ctNoLink(r, p)) return false;
    var m = ["A", "B", "C", "D"].map(function(x) {
        var y = r.pairs[x];
        return y && y.key === (x === "A" || x === "B" ? "ct_open" : "ct_short") ? y.m : NaN;
    });
    if (m.some(isNaN) || !(Math.min.apply(null, m) > CT_NEAR_M)) return false;
    return ctSamePlace(Math.min.apply(null, m), Math.max.apply(null, m));
}

/* Where the cable test found the cable's far end, when it can be told: the
 * opens of a disconnected cable, all four pairs of one ending at a device
 * that does not answer, or C and D joined at a 10/100 PoE device's power
 * input. NaN otherwise. */
function ctFarEnd(r) {
    var ps = r.disc || r.noans ? ["A", "B", "C", "D"] : r.pairs && ctPoeLike(r) ? ["C", "D"] : [];
    if (!ps.length) return NaN;
    return ps.reduce(function(a, x) {
        return a + r.pairs[x].m;
    }, 0) / ps.length;
}

/* The pairs the link ran on just before the test: A and B at 10 or 100
 * Mbit, all four faster; none when it was down or is not known. */
function ctLinkPairs(r) {
    var l = r.link || "";
    return /^10{1,2}M/.test(l) ? ["A", "B"] : l && l !== "DOWN" ? ["A", "B", "C", "D"] : [];
}

/* A pair that carried the link just before the test and now reads open or
 * short: a working link rules that out, so the device at the far end was
 * still sending on it (a 10/100 device keeps sending link pulses on B while
 * the port is silenced). A mismatch can be real on a working pair. */
function ctBusyPair(r, pair) {
    var k = r.pairs[pair] && r.pairs[pair].key;
    return (k === "ct_open" || k === "ct_short" || k === "ct_cross") && ctLinkPairs(r).indexOf(pair) >= 0;
}

/* A pair that carried the link just before the test and reads an impedance
 * mismatch at the cable's far end: the device's own socket, which does not
 * look like a cable while it waits for its link. The far end is where the
 * test found it (ctFarEnd), else another pair's fault; good pairs' distances
 * are too loose to tell a kink near the end from the device. A mismatch
 * along the cable stays a fault. */
function ctDevicePair(r, pair) {
    var x = r.pairs[pair];
    if (!x || x.key !== "ct_mismatch" || isNaN(x.m) || ctLinkPairs(r).indexOf(pair) < 0) return false;
    var far = ctFarEnd(r);
    if (isNaN(far)) ["A", "B", "C", "D"].forEach(function(p) {
        var y = r.pairs[p];
        if (p !== pair && y && y.key !== "ct_ok" && y.key !== "ct_unknown" && !isNaN(y.m) && !(far >= y.m)) far = y.m;
    });
    return !isNaN(far) && (x.m >= far || ctSamePlace(x.m, far));
}

/* Badge class of one pair's result */
function ctPairCls(r, pair) {
    var k = r.pairs[pair].key;
    if (r.empty || r.disc || r.noans) return "badge";
    if (k === "ct_ok") return "badge ok";
    if (k === "ct_unknown") return "badge";
    if (ctBusyPair(r, pair) || ctDevicePair(r, pair)) return "badge warn";
    return (pair === "C" || pair === "D") && ctPoeLike(r) ? "badge warn" : "badge bad";
}

/* One verdict for the cable: [badge class, text] */
function ctVerdict(r) {
    if (r.empty) return ["badge", t("ct_v_empty")];
    if (r.disc) return ["badge", t("ct_v_disc")];
    if (r.noans) return ["badge", t("ct_v_noans")];
    var cls = ["A", "B", "C", "D"].filter(function(p) {
        return r.pairs[p];
    }).map(function(p) {
        return ctPairCls(r, p);
    });
    if (cls.indexOf("badge bad") >= 0) return ["badge bad", t("ct_v_fault")];
    if (cls.indexOf("badge") >= 0) return ["badge", t("ct_unknown")];
    if (cls.indexOf("badge warn") >= 0) return ["badge warn", t("ct_v_check")];
    return ["badge ok", t("ct_ok")];
}

/* Whether PoE powers a device on the port; false when it cannot be told. */
function ctPowered(port) {
    if (!S.info || !S.info.poe) return Promise.resolve(false);
    return getJSON("/poe.json").then(function(list) {
        return list.some(function(p) {
            return String(p.port) === String(port) && p.on;
        });
    }).catch(function() {
        return false;
    });
}

function ctBadge(cls, text) {
    return h("span", {
        class: cls + " fx",
        text: text
    });
}

/* Columns of the Cable diagnostics table */
var CT_COL = {
    open: 0,
    port: 1,
    name: 2,
    link: 3,
    lc: 4,
    cable: 5,
    dist: 6,
    when: 7,
    act: 8,
    n: 9
};

/* A distance; on a good pair "≈", as there was no fault to measure to */
function ctDist(m, ok) {
    return isNaN(m) ? "—" : (ok ? "≈ " : "") + m.toFixed(1) + " m";
}

/* The port's own distance: the nearest fault, or with every pair good where
 * most pairs agree. A good pair has no fault to measure to and now and then
 * reads far off (84 m on a 6 m cable), so the largest group of pairs within
 * the pair allowance of each other counts, the longest of it, as the shorter
 * reads are often joints on the way; a tie goes to the longer group, and
 * no two pairs agreeing gives NaN. [metres, good] */
function ctNearest(r) {
    var d = NaN,
        ok = [];
    ["A", "B", "C", "D"].forEach(function(p) {
        var x = r.pairs[p];
        if (!x || isNaN(x.m)) return;
        if (x.key !== "ct_ok") {
            if (!(d <= x.m)) d = x.m;
        } else ok.push(x.m);
    });
    return isNaN(d) ? [ctAgree(ok), true] : [d, false];
}

/* The longest of the largest group of distances within the pair allowance of
 * each other, at least two; NaN when no two agree */
function ctAgree(v) {
    var best = 0,
        far = NaN,
        i, j;
    v = v.slice().sort(function(a, b) {
        return a - b;
    });
    for (i = 0; i < v.length; i++)
        for (j = i + 1; j < v.length && ctSamePlace(v[i], v[j]); j++)
            if (j - i + 1 > best || (j - i + 1 === best && v[j] > far)) {
                best = j - i + 1;
                far = v[j];
            }
    return far;
}

/* A pair's result in its badge: short enough for the column, in full on hover */
var CT_SHORT = {
    ct_cross: "ct_p_cross",
    ct_mismatch: "ct_p_mismatch"
};

/* "Speed  100M": a muted label and its value, for a detail line */
function ctKv(cell, label, value, cls) {
    cell.textContent = "";
    cell.appendChild(h("span", {
        class: "mut",
        style: "display:inline-block;width:96px",
        text: label
    }));
    cell.appendChild(h("span", {
        class: cls || "",
        text: value
    }));
}

/* Detail lines under an open port: one per pair, and the link check's
 * figures beside them. */
var CT_SUB = ["A", "B", "C", "D"];

/* The detail lines under a port: one per pair under Cable test and
 * Distance, the link check's figures under Link check. */
function ctDetail(p, any) {
    var r = CT[p.port] || {},
        l = LC[p.port],
        lk = l && l.kv;
    // the link's speed is in the Link column: a faster one only when both
    // ends could run it
    var lines = !lk ? [] : [lk.link && lk.best > lk.link ? [t("lc_k_best"), lcLabel(lk.best), "warn"] : null,
        lk.len ? [t("lc_k_len"), "≈ " + lk.len + " m", "", t("lc_len_tip")] : null,
        [t("lc_k_err", {
            s: LC_SAMPLE_MS / 1000
        }), String(lk.rise), lk.rise > 0 ? "bad" : ""],
        [t("lc_k_total"), String(lk.total), ""]
    ].filter(Boolean);
    CT_SUB.forEach(function(pair, i) {
        var tr = $("ct-sub" + p.port + pair),
            x = r.pairs && r.pairs[pair];
        var lc = tr.cells[CT_COL.lc];
        if (lines[i]) ctKv(lc, lines[i][0], lines[i][1], lines[i][2] && "badge-text " + lines[i][2]);
        else lc.textContent = "";
        lc.title = lines[i] && lines[i][3] || "";
        var c = tr.cells[CT_COL.cable];
        c.textContent = "";
        if (x) {
            c.appendChild(h("span", {
                class: "mut",
                style: "display:inline-block;width:22px",
                text: pair
            }));
            var b = ctBadge(ctPairCls(r, pair), t(CT_SHORT[x.key] || x.key));
            b.title = t(x.key);
            c.appendChild(ctTap(b, p, any));
        }
        var dc = tr.cells[CT_COL.dist],
            ok = !!(x && x.key === "ct_ok");
        dc.textContent = x ? ctDist(x.m, ok) : "";
        dc.classList.toggle("mut", ok && !isNaN(x.m));
        dc.title = ok && !isNaN(x.m) ? t("ct_ok_tip") : "";
    });
}

/* The port's index in S.ports now: the list is replaced on every refresh,
 * so a port object kept by a pill or a popup goes stale. */
function ctIdx(port) {
    for (var i = 0; i < S.ports.length; i++)
        if (S.ports[i].port === port) return i;
    return -1;
}

/* Whether a cable type or loss is set for the port */
function cableSet(p) {
    return !!(p && (p.cableType || (p.cable && p.cable !== 100)));
}

/* The disagreement in words, naming the cable type when one is set */
function ctLenOff(port, k, c) {
    var p = S.ports[ctIdx(port)],
        a = {
            l: k.len + " m",
            d: ctDist(c.far)
        };
    if (!cableSet(p)) return t("lc_m_len_off", a);
    a.c = cableText(p);
    return t("lc_m_len_off_set", a);
}

/* Disagreements already prompted for, by port, far end and raw length */
var CT_ASKED = {};

/* After a test or a link check: the cable type dialog for the first port
 * whose length from signal loss disagrees with the cable test, once each,
 * when nothing else runs and no other dialog is open. */
function ctPrompt() {
    setTimeout(function() {
        if (ctBusy || lcBusy || !S.ports || $("mback").classList.contains("show")) return;
        S.ports.some(function(p, i) {
            // a cable type already set is the owner's choice: the popup
            // still says it disagrees, without a prompt
            var c = !cableSet(p) && ctCalib(CT[p.port] || {}, LC[p.port]);
            if (!c) return false;
            var key = p.port + ":" + c.far.toFixed(1) + ":" + LC[p.port].kv.raw;
            if (CT_ASKED[key]) return false;
            CT_ASKED[key] = true;
            cableDialog(i, c);
            return true;
        });
    }, 400);
}

/* The findings of a port in a popup, opened from its result pills; with a
 * button that sets the cable to match the cable test, when that helps. */
function ctPopup(p) {
    var r = CT[p.port] || {},
        l = LC[p.port],
        c = ctCalib(r, l),
        body = h("div");
    ctMessages(r, l, p.port).forEach(function(m) {
        body.appendChild(h("p", {
            class: "ct-msg"
        }, [h("span", {
            class: "badge-text " + m[0],
            text: "● "
        }), document.createTextNode(m[1])]));
    });
    var btns = [h("button", {
        class: "ctl" + (c ? "" : " pri"),
        text: t("c_close"),
        onclick: closeModal
    })];
    if (c) btns.push(h("button", {
        class: "ctl pri",
        text: t("ct_calib"),
        onclick: function() {
            var i = ctIdx(p.port);
            if (i >= 0) cableDialog(i, c);
        }
    }));
    modal(t("ct_f_title", {
        p: p.port
    }), body, btns);
}

/* A result pill that opens the port's findings, when it has any and is not
 * itself OK */
function ctTap(el, p, any) {
    if (!any || el.classList.contains("ok")) return el;
    el.classList.add("tap");
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.onclick = function(e) {
        e.stopPropagation();
        ctPopup(p);
    };
    el.onkeydown = function(e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        ctPopup(p);
    };
    return el;
}

/* Pairs with the same result, for one message: [{key, pairs: "C, D", d: "8.0–8.1 m"}] */
function ctGroups(r, skip) {
    var groups = [];
    ["A", "B", "C", "D"].forEach(function(p) {
        var x = r.pairs[p];
        if (!x || x.key === "ct_ok" || skip(p)) return;
        var g = groups.filter(function(g) {
            return g.key === x.key;
        })[0];
        if (!g) groups.push(g = {
            key: x.key,
            p: [],
            m: []
        });
        g.p.push(p);
        if (!isNaN(x.m)) g.m.push(x.m);
    });
    return groups.map(function(g) {
        var lo = Math.min.apply(null, g.m),
            hi = Math.max.apply(null, g.m);
        return {
            key: g.key,
            pairs: g.p.join(", "),
            d: !g.m.length ? "—" : (lo === hi ? lo.toFixed(1) : lo.toFixed(1) + "–" + hi.toFixed(1)) + " m"
        };
    });
}

/* The length from signal loss when it is more than 15% off the far end the
 * cable test found: {far, pct}, pct the loss that would make them agree, in
 * % of 24 AWG solid copper; null when they agree or cannot be compared. */
function ctCalib(r, l) {
    var k = l && l.kv,
        far = ctFarEnd(r);
    if (!k || !k.raw || !k.len || isNaN(far) || far < CT_NEAR_M) return null;
    if (Math.abs(k.len - far) <= 0.15 * far) return null;
    var pct = Math.round(k.raw * 100 / far);
    return pct >= 50 && pct <= 250 ? {
        far: far,
        pct: pct
    } : null;
}

/* What the results mean, one [class, text] per finding: cable faults, the
 * PoE pattern, then the link check. */
function ctMessages(r, l, port) {
    var out = [],
        poe = r.pairs ? ctPoeLike(r) : false;
    if (r.empty) out.push(["", t("ct_m_empty", {
        d: CT_NEAR_M.toFixed(1) + " m"
    })]);
    else if (r.disc) out.push(["", t("ct_m_disc", {
        d: ctDist(ctFarEnd(r))
    })]);
    else if (r.noans) out.push(["", t("ct_m_noans", {
        d: ctDist(ctFarEnd(r))
    })]);
    else if (r.pairs) {
        var busy = ["A", "B", "C", "D"].filter(function(p) {
                return ctBusyPair(r, p);
            }),
            dev = ["A", "B", "C", "D"].filter(function(p) {
                return ctDevicePair(r, p);
            });
        ctGroups(r, function(p) {
            return poe && (p === "C" || p === "D") || busy.indexOf(p) >= 0 || dev.indexOf(p) >= 0;
        }).forEach(function(g) {
            out.push([g.key === "ct_unknown" ? "" : "bad", t("ct_m_" + g.key.slice(3), {
                p: g.pairs,
                d: g.d
            })]);
        });
        if (busy.length) out.push(["warn", t("ct_busy_note", {
            p: busy.join(", "),
            l: r.link.replace(/-.*/, "")
        })]);
        if (dev.length) {
            var dm = dev.map(function(p) {
                    return r.pairs[p].m;
                }),
                lo = Math.min.apply(null, dm),
                hi = Math.max.apply(null, dm);
            out.push(["warn", t("ct_dev_note", {
                p: dev.join(", "),
                d: (lo === hi ? lo.toFixed(1) : lo.toFixed(1) + "–" + hi.toFixed(1)) + " m",
                l: r.link.replace(/-.*/, "")
            })]);
        }
        if (poe) out.push(["warn", t("ct_poe_note")]);
    }
    var k = l && l.kv;
    if (k && k.link && k.best > k.link) out.push(["warn", t("lc_m_slower", {
        l: lcLabel(k.link),
        b: lcLabel(k.best)
    })]);
    if (k && k.rise > 0) out.push(["bad", t("lc_m_errors", {
        n: k.rise,
        s: LC_SAMPLE_MS / 1000
    })]);
    var c = ctCalib(r, l);
    if (c) out.push(["warn", ctLenOff(port, k, c)]);
    return out;
}

function ctRow(p) {
    var tr = $("ct-row" + p.port);
    if (!tr) return;
    var r = CT[p.port] || {},
        l = LC[p.port],
        has = !!(r.pairs || (l && l.kv)),
        open = has && CT_OPEN[p.port],
        C = CT_COL;
    r.empty = !!r.pairs && ctEmpty(r, p);
    r.disc = !!r.pairs && !r.empty && ctDisc(r, p);
    r.noans = !!r.pairs && !r.empty && !r.disc && ctNoAnswer(r, p);
    var any = !r.busy && ctMessages(r, l, p.port).length > 0;
    tr.style.cursor = has ? "pointer" : "";
    tr.cells[C.open].textContent = has ? (open ? "▾" : "▸") : "";
    tr.cells[C.name].textContent = p.name || "-";
    tr.cells[C.link].innerHTML = linkBadge(p);
    var lc = tr.cells[C.lc];
    lc.textContent = !l ? "—" : l.busy ? t("lc_running") : "";
    if (l && !l.busy) lc.appendChild(ctTap(ctBadge(l.cls, l.text), p, any));
    var cc = tr.cells[C.cable];
    cc.textContent = r.busy ? t("ct_running") : r.err ? r.err : r.pairs ? "" : "—";
    if (r.pairs && !r.busy) {
        var v = ctVerdict(r);
        cc.appendChild(ctTap(ctBadge(v[0], v[1]), p, any));
    }
    var dc = tr.cells[C.dist],
        near = r.pairs && !r.busy && !r.empty ? (r.disc || r.noans ? [ctFarEnd(r), false] : ctNearest(r)) : null,
        far = near && near[1] && !isNaN(near[0]);
    dc.textContent = r.busy ? "" : near ? ctDist(near[0], near[1]) : "—";
    dc.classList.toggle("mut", !!far);
    dc.title = far ? t("ct_ok_tip") : "";
    tr.cells[C.when].textContent = r.busy ? "" : r.when || (r.pairs ? t("ct_kept") : "—");
    tr.cells[C.act].querySelector("button").disabled = ctBusy;
    if (open) ctDetail(p, any);
    // the rule under a port closes its group: under the last line shown
    tr.classList.toggle("ct-grp", !open);
    CT_SUB.forEach(function(pair, i) {
        var s = $("ct-sub" + p.port + pair);
        s.style.display = open ? "" : "none";
        s.classList.toggle("ct-grp", open && i === CT_SUB.length - 1);
    });
}

function ctRows() {
    var tb = $("ct-table").tBodies[0],
        C = CT_COL;
    if (!S.ports) return;
    if (!tb.rows.length) S.ports.forEach(function(p) {
        if (p.isSFP) return;
        var tr = tb.insertRow(),
            n;
        tr.id = "ct-row" + p.port;
        tr.className = "ct-port ct-grp";
        for (n = 0; n < C.n; n++) tr.insertCell();
        tr.cells[C.open].className = "ct-chev";
        tr.cells[C.port].textContent = p.port;
        tr.cells[C.dist].className = "num";
        tr.cells[C.when].className = "small mut ct-when";
        tr.cells[C.act].className = "num";
        tr.cells[C.act].appendChild(h("button", {
            class: "ctl",
            text: t("ct_test"),
            onclick: function(e) {
                e.stopPropagation();
                confirmModal(t("ct_q_t", {
                    p: p.port
                }), t("ct_q"), function() {
                    ctRun(p.port)
                });
            }
        }));
        tr.addEventListener("click", function() {
            CT_OPEN[p.port] = !CT_OPEN[p.port];
            ctRow(p);
        });
        // detail lines, in the same columns as the port row
        CT_SUB.forEach(function(pair) {
            var s = tb.insertRow();
            s.id = "ct-sub" + p.port + pair;
            s.className = "ct-sub";
            s.style.display = "none";
            for (n = 0; n < C.n; n++) s.insertCell();
            s.cells[C.dist].className = "num";
        });
    });
    S.ports.forEach(ctRow);
    $("ct-all").disabled = ctBusy;
    $("lc-run").disabled = lcBusy;
}

function ctPoll(port, until) {
    // api(), not postCmd(): a request lost while the link is down for the
    // test is expected and retried, not an error to toast.
    return api("/cmd", {
        method: "POST",
        body: "port " + port + " cabletest show"
    }).then(function(r) {
        var txt = r.body || "";
        if (!r.ok || /Cable test running/.test(txt)) throw new Error("running");
        return txt;
    }).catch(function(e) {
        // Running, or the link through this port is down for the test.
        if (Date.now() > until) throw new Error(t("ct_timeout"));
        return new Promise(function(res) {
            setTimeout(res, 1000)
        }).then(function() {
            return ctPoll(port, until)
        });
    });
}

/* One test; resolves when it is done or failed, never rejects. */
function ctRun(port) {
    if (ctBusy) return Promise.resolve();
    ctBusy = true;
    var p = S.ports.filter(function(x) {
            return x.port === port;
        })[0],
        link = p ? p.link : "";
    CT[port] = {
        busy: true
    };
    ctRows();
    // Whether PoE powers a device is read before the test, while it is linked.
    return ctPowered(port).then(function(pd) {
        return postCmd("port " + port + " cabletest", true).then(function(r) {
            var txt = r.body || "";
            if (/Port is off/.test(txt)) throw new Error(t("ct_off"));
            if (/No cable test on this PHY/.test(txt)) throw new Error(t("ct_nophy"));
            return ctPoll(port, Date.now() + 20000);
        }).then(function(txt) {
            if (/timed out/.test(txt)) throw new Error(t("ct_timeout"));
            var pairs = ctParse(txt);
            if (!pairs) throw new Error(t("ct_none"));
            var lb = ctLinkBefore(txt);
            CT[port] = {
                pairs: pairs,
                pd: pd,
                // the switch's own record, else the link the page saw
                link: lb !== undefined ? lb : link,
                // the switch's clock when it has the time, else this computer's
                when: ctWhen(txt) || ctStamp(new Date())
            };
        });
    }).catch(function(e) {
        CT[port] = {
            err: e.message || String(e)
        };
    }).then(function() {
        ctBusy = false;
        ctRows();
        ctPrompt();
    });
}

/* The switch keeps the result of its last test: put it in its row, e.g. after
 * a test cut the connection this page came through. Whether the port was
 * linked at 10/100 before that test is not known, so its C/D shorts stay red. */
function ctLast() {
    if (ctBusy || !S.ports) return;
    S.ports.forEach(function(p) {
        if (p.isSFP || CT[p.port]) return;
        api("/cmd", {
            method: "POST",
            body: "port " + p.port + " cabletest show"
        }).then(function(r) {
            var txt = r.body || "";
            var pairs = r.ok && /^Cable test port /m.test(txt) && !/timed out/.test(txt) ? ctParse(txt) : null;
            if (!pairs || CT[p.port]) return;
            var r = CT[p.port] = {
                pairs: pairs,
                link: ctLinkBefore(txt),
                when: ctWhen(txt)
            };
            ctRows();
            // whether PoE powered a device then is not recorded: as it is now
            ctPowered(p.port).then(function(pd) {
                if (CT[p.port] !== r) return;
                r.pd = pd;
                ctRows();
            });
        }).catch(function() {});
    });
}

/* Speeds in Mbit/s from `port <n> show`: "Link speed: 100M full duplex",
 * "advertising: 10Base-Half ... 2500BaseN-Full", "Link Partner advertises: ..." */
function lcSpeeds(s) {
    return (s.match(/\d+G?Base/g) || []).map(function(w) {
        var n = parseInt(w, 10);
        return /GBase/.test(w) ? n * 1000 : n;
    });
}

function lcLink(txt) {
    var m = txt.match(/Link speed: (\d+)(M|G)/);
    return m ? parseInt(m[1], 10) * (m[2] === "G" ? 1000 : 1) : 0;
}

function lcLabel(n) {
    return n >= 1000 ? n / 1000 + "G" : n + "M";
}

/* The fastest speed both ends advertise, 0 when it cannot be told: a forced
 * speed at our end, or a partner that does not autonegotiate. */
function lcBest(txt) {
    if (/Forced speed/.test(txt)) return 0;
    var ours = txt.match(/advertising:(.*)/),
        theirs = txt.match(/Link Partner advertises:(.*)/);
    if (!ours || !theirs) return 0;
    var a = lcSpeeds(ours[1]),
        b = lcSpeeds(theirs[1]);
    return a.filter(function(n) {
        return b.indexOf(n) >= 0;
    }).reduce(function(x, n) {
        return Math.max(x, n);
    }, 0);
}

function lcErrors() {
    return getJSON("/traffic.json").then(function(list) {
        var e = {};
        list.forEach(function(p) {
            e[p.port] = parseInt(p.rxB, 16) || 0;
        });
        return e;
    });
}

var LC_SAMPLE_MS = 10000;

/* Check every linked RJ45 port without touching it: the link speed against the
 * fastest both ends support (slower means a pair is likely bad), and receive
 * errors over LC_SAMPLE_MS. */
function lcRun() {
    if (lcBusy || !S.ports) return;
    var ports = S.ports.filter(function(p) {
        return !p.isSFP && p.enabled && p.link !== "DOWN";
    });
    LC = {};
    ports.forEach(function(p) {
        LC[p.port] = {
            busy: true
        };
    });
    lcBusy = true;
    ctRows();
    var start = Date.now(),
        before, show = {};
    lcErrors().then(function(e) {
        before = e;
        return ports.reduce(function(chain, p) {
            return chain.then(function() {
                return api("/cmd", {
                    method: "POST",
                    body: "port " + p.port + " show"
                }).then(function(r) {
                    show[p.port] = r.ok ? r.body || "" : "";
                });
            });
        }, Promise.resolve());
    }).then(function() {
        return new Promise(function(res) {
            setTimeout(res, Math.max(0, start + LC_SAMPLE_MS - Date.now()))
        });
    }).then(lcErrors).then(function(after) {
        ports.forEach(function(p) {
            var txt = show[p.port] || "",
                link = lcLink(txt),
                best = lcBest(txt),
                total = after[p.port] || 0,
                rise = total - (before[p.port] || 0);
            LC[p.port] = rise > 0 ? {
                cls: "badge bad",
                text: t("lc_errors", {
                    n: rise
                })
            } : link && best > link ? {
                cls: "badge warn",
                text: t("lc_slow")
            } : !txt ? {
                cls: "badge",
                text: t("ct_unknown")
            } : {
                cls: "badge ok",
                text: t("ct_ok")
            };
            LC[p.port].kv = txt ? {
                len: +((txt.match(/Cable length: about (\d+) m/) || [])[1] || 0),
                // as 24 AWG solid copper: printed apart when a cable type is set
                raw: +((txt.match(/\((\d+) m as 24 AWG solid copper\)/) || txt.match(/Cable length: about (\d+) m/) || [])[1] || 0),
                link: link,
                best: best,
                rise: rise,
                total: total
            } : null;
        });
    }).catch(function() {
        ports.forEach(function(p) {
            LC[p.port] = {
                cls: "badge",
                text: t("ct_unknown")
            };
        });
    }).then(function() {
        lcBusy = false;
        ctRows();
        ctPrompt();
    });
}

$("lc-run").addEventListener("click", lcRun);

$("ct-all").addEventListener("click", function() {
    confirmModal(t("ct_all_t"), t("ct_all_q"), function() {
        var ports = S.ports.filter(function(p) {
            return !p.isSFP && p.enabled;
        });
        ports.reduce(function(chain, p) {
            return chain.then(function() {
                return ctRun(p.port)
            });
        }, Promise.resolve());
    });
});

tabHooks.ports = {
    enter: function() {
        needPorts(function() {
            buildPorts();
            ctRows();
            ctLast();
            portsLldp()
        })
    },
    status: function() {
        portsStatus();
        if (Date.now() - lldpTipT > 30000) portsLldp()
    },
};

var STP_PF = {
    EN: 1,
    ADMEDGE: 2,
    AUTOEDGE: 4,
    BPDUG: 8,
    ROOTG: 16,
    FILTER: 32,
    OPEREDGE: 64,
    TRIP: 128
};
var stpSig = "",
    stpCur = null;

function stpSel(id, opts) {
    var s = h("select", {
        class: "in",
        id: id,
        onchange: stpTouch
    });
    opts.forEach(function(o) {
        s.appendChild(h("option", {
            value: o[0],
            text: o[1]
        }))
    });
    return s;
}

function stpTouch() {
    this.closest("tr,.card").dataset.dirty = "1"
}

function fmtBridge(hex) {
    if (!hex || hex.length < 16) return "-";
    return parseInt(hex.slice(0, 4), 16) + " / " + hex.slice(4).replace(/(..)(?=.)/g, "$1:");
}

function stpEnt(pt) {
    pt.lag = pt.p > 100 ? pt.p - 100 : 0
}

function stpKey(pt) {
    return pt.lag ? "L" + pt.lag : String(pt.p)
}

function stpName(pt) {
    return pt.lag ? "LAG" + pt.lag + " (" + rangeStr(pt.mbr) + ")" : String(pt.p)
}

function stpDhms(x) {
    return Math.floor(x / 86400) + "d " + Math.floor(x / 3600) % 24 + "h " + Math.floor(x / 60) % 60 + "m " + x % 60 + "s"
}

function stpPre(k) {
    return k.charAt(0) === "L" ? "stp lag " + k.slice(1) + " " : "stp port " + k + " "
}

function stpBuild(ports) {
    var tb = $("stpcfg").tBodies[0],
        st = $("stpstat").tBodies[0],
        ct = $("stpcnt").tBodies[0];
    tb.innerHTML = "";
    st.innerHTML = "";
    ct.innerHTML = "";
    ports.forEach(function(pt) {
        var p = stpKey(pt);
        var tr = tb.insertRow();
        tr.insertCell().textContent = stpName(pt);
        var sw = h("label", {
            class: "switch"
        }, [h("input", {
            type: "checkbox",
            id: "sten" + p,
            onchange: stpTouch
        }), h("i")]);
        tr.insertCell().appendChild(sw);
        tr.insertCell().appendChild(stpSel("sted" + p, [
            ["auto", t("c_auto")],
            ["on", t("c_on")],
            ["off", t("c_offc")]
        ]));
        tr.insertCell().appendChild(h("input", {
            class: "in",
            id: "stco" + p,
            type: "number",
            min: "0",
            max: "200000000",
            style: "width:9em",
            onchange: stpTouch
        }));
        var pr = [];
        for (var v = 0; v <= 240; v += 16) pr.push([String(v), String(v)]);
        tr.insertCell().appendChild(stpSel("stpr" + p, pr));
        tr.insertCell().appendChild(stpSel("stgu" + p, [
            ["none", t("stp_g_none")],
            ["bpdu", t("stp_g_bpdu")],
            ["root", t("stp_g_root")]
        ]));
        tr.insertCell().appendChild(stpSel("stfi" + p, [
            ["off", t("c_offc")],
            ["on", t("c_on")]
        ]));
        tr.insertCell().appendChild(stpSel("stpp" + p, [
            ["auto", t("c_auto")],
            ["on", t("c_on")],
            ["off", t("c_offc")]
        ]));
        tr.insertCell().appendChild(h("button", {
            class: "ctl",
            text: t("c_apply"),
            onclick: function() {
                stpApplyPort(p)
            }
        }));
        var sr = st.insertRow();
        sr.insertCell().textContent = stpName(pt);
        ["ro", "st", "db", "dp", "dc", "oe", "op", "pv"].forEach(function(k) {
            sr.insertCell().id = "st" + k + p
        });
        sr.insertCell().appendChild(h("button", {
            class: "ctl",
            id: "stmc" + p,
            text: t("stp_mcheck"),
            title: t("stp_mcheck_t"),
            onclick: function() {
                postCmd(stpPre(p) + "mcheck").then(stpLoad).catch(function() {})
            }
        }));
        var cr = ct.insertRow();
        cr.insertCell().textContent = stpName(pt);
        ["rx", "tx", "trx", "ttx", "age"].forEach(function(k) {
            cr.insertCell().id = "sc" + k + p
        });
    });
}

function stpPortVals(pt) {
    var f = pt.f;
    return {
        en: !!(f & STP_PF.EN),
        edge: (f & STP_PF.ADMEDGE) ? "on" : ((f & STP_PF.AUTOEDGE) ? "auto" : "off"),
        cost: parseInt(pt.pc),
        prio: String(pt.prio),
        guard: (f & STP_PF.BPDUG) ? "bpdu" : ((f & STP_PF.ROOTG) ? "root" : "none"),
        filter: (f & STP_PF.FILTER) ? "on" : "off",
        p2p: ["auto", "on", "off"][pt.p2] || "auto",
    };
}

function stpCnt(c) {
    c.ports.forEach(function(pt) {
        stpEnt(pt);
        var p = stpKey(pt);
        if (!$("scrx" + p)) return;
        var v = [0, 1, 2, 3].map(function(k) {
                return parseInt(pt.c.slice(8 * k, 8 * k + 8), 16)
            }),
            age = parseInt(pt.c.slice(32, 36), 16);
        ["rx", "tx", "trx", "ttx"].forEach(function(k, i) {
            $("sc" + k + p).textContent = v[i]
        });
        $("scage" + p).textContent = !v[0] ? "-" : (age === 0xffff ? ">" : "") + Math.floor(age / c.hz);
    });
}

function stpLoad() {
    return getJSON("/stp.json").then(function(s) {
        s.ports.forEach(stpEnt);
        s.ports.sort(function(a, b) {
            return (a.lag - b.lag) || (a.p - b.p)
        });
        var sig = s.ports.map(function(pt) {
            return stpKey(pt) + (pt.hasOwnProperty("mbr") && pt.mbr.join(",") || "");
        }).join();
        if (sig !== stpSig) {
            stpSig = sig;
            stpBuild(s.ports);
        }
        stpCur = s;
        var en = $("stpen");
        if (document.activeElement !== en) en.checked = s.on;
        var msg;
        if (!s.on) msg = t("stp_off_msg");
        else {
            var me = (s.prio * 4096).toString(16).padStart(4, "0") + s.myMac,
                tc = parseInt(s.tc),
                rp = "-";
            s.ports.forEach(function(pt) {
                if (pt.role === 1) rp = stpName(pt)
            });
            msg = t("stp_bridge") + " " + fmtBridge(me) + (s.weRoot ?
                    " (" + t("stp_root_self") + ")" :
                    "; " + t("stp_root") + " " + fmtBridge(s.rootPrio + s.rootMac) + " " + t("stp_via") + " " + rp + ", " + t("stp_cost") + " " + parseInt(s.cost)) +
                "; " + t("stp_tc") + ": " + tc + (tc ? " (" + t("stp_lasttc") + " " + stpDhms(parseInt(s.tcs)) + ")" : "") +
                "; " + t("stp_times") + " " + s.rMaxage + " / " + s.rFwd + " s";
        }
        $("stpids").textContent = msg;
        var bc = $("stpbridge");
        if (!bc.dataset.dirty) {
            $("stpver").value = s.type;
            $("stppcs").value = s.pcs;
            $("stpbh").value = s.bh;
            $("stpprio").value = String(s.prio);
            $("stphello").value = s.hello;
            $("stpmaxage").value = s.maxage;
            $("stpfwd").value = s.fwd;
            $("stptxhold").value = s.txhold;
        }
        s.ports.forEach(function(pt) {
            var p = stpKey(pt);
            var trip = (pt.f & STP_PF.TRIP) ? " " + badge(t("stp_trip"), "bad", t("stp_trip_t")) : "";
            $("stro" + p).textContent = s.on && pt.role ? t("stp_r" + pt.role) : "-";
            $("stst" + p).innerHTML = s.on ? (pt.lk ? badge(t("stp_s" + pt.st), pt.st === 3 ? "ok" : "") : badge(t("stp_nolink"))) + trip : "-";
            $("stdb" + p).textContent = s.on ? fmtBridge(pt.db) : "-";
            $("stdp" + p).textContent = s.on ? parseInt(pt.dp.slice(0, 2), 16) + "." + parseInt(pt.dp.slice(2), 16) : "-";
            $("stdc" + p).textContent = s.on ? parseInt(pt.dc) : "-";
            $("stoe" + p).textContent = s.on ? t((pt.f & STP_PF.OPEREDGE) ? "c_yes" : "c_no") : "-";
            $("stop" + p).textContent = s.on ? t(pt.p2 === 2 ? "c_no" : "c_yes") : "-";
            $("stpv" + p).textContent = s.on && pt.role ? (s.type == "rstp" && !pt.lg ? "RSTP" : "STP") : "-";
            $("stmc" + p).disabled = !(s.on && pt.role && s.type == "rstp");
            var row = $("sten" + p).closest("tr");
            if (row.dataset.dirty) return;
            var v = stpPortVals(pt);
            $("sten" + p).checked = v.en;
            $("sted" + p).value = v.edge;
            $("stco" + p).value = v.cost;
            $("stpr" + p).value = v.prio;
            $("stgu" + p).value = v.guard;
            $("stfi" + p).value = v.filter;
            $("stpp" + p).value = v.p2p;
        });
        if ($("stpcntd").open) return getJSON("/stpcnt.json").then(stpCnt);
    }).catch(function() {});
}

function stpApplyPort(p) {
    var cur = null;
    (stpCur ? stpCur.ports : []).forEach(function(pt) {
        if (stpKey(pt) === p) cur = stpPortVals(pt)
    });
    var cost = parseInt($("stco" + p).value, 10);
    if (isNaN(cost) || cost < 0 || cost > 200000000) {
        toast(t("stp_cost_err"), "err");
        return;
    }
    var w = {
        en: $("sten" + p).checked,
        edge: $("sted" + p).value,
        cost: cost,
        prio: $("stpr" + p).value,
        guard: $("stgu" + p).value,
        filter: $("stfi" + p).value,
        p2p: $("stpp" + p).value
    };
    var cmds = [],
        pre = stpPre(p);
    if (!cur || w.edge !== cur.edge) cmds.push(pre + "edge " + w.edge);
    if (!cur || w.cost !== cur.cost) cmds.push(pre + "cost " + w.cost);
    if (!cur || w.prio !== cur.prio) cmds.push(pre + "prio " + w.prio);
    if (!cur || w.guard !== cur.guard) cmds.push(pre + "guard " + w.guard);
    if (!cur || w.filter !== cur.filter) cmds.push(pre + "filter " + w.filter);
    if (!cur || w.p2p !== cur.p2p) cmds.push(pre + "p2p " + w.p2p);
    if (!cur || w.en !== cur.en) cmds.push(pre + (w.en ? "on" : "off"));
    delete $("sten" + p).closest("tr").dataset.dirty;
    if (!cmds.length) return;
    postCmds(cmds).then(stpLoad).catch(function() {});
}
$("stpbridge").addEventListener("change", function() {
    this.dataset.dirty = "1"
});
$("stpbapply").addEventListener("click", function() {
    var s = stpCur || {},
        cmds = [];
    var ver = $("stpver").value,
        prio = $("stpprio").value;
    if (ver !== s.type) cmds.push("stp version " + ver);
    if (prio !== String(s.prio)) cmds.push("stp prio " + prio);
    if ($("stppcs").value !== s.pcs) cmds.push("stp pathcost " + $("stppcs").value);
    if ($("stpbh").value !== s.bh) cmds.push("stp bpdu " + $("stpbh").value);
    [
        ["stphello", "hello"],
        ["stpmaxage", "maxage"],
        ["stpfwd", "fwd"],
        ["stptxhold", "txhold"]
    ].forEach(function(f) {
        var v = $(f[0]).value;
        if (String(v) !== String(s[f[1]])) cmds.push("stp " + f[1] + " " + v);
    });
    delete $("stpbridge").dataset.dirty;
    if (!cmds.length) return;
    postCmds(cmds).then(stpLoad).catch(function() {});
});
$("stpen").addEventListener("change", function() {
    var el = this,
        want = el.checked;
    el.checked = !want;
    confirmModal(t(want ? "stp_en_q" : "stp_dis_q"), t(want ? "stp_en_d" : "stp_dis_d"),
        function() {
            postCmd("stp " + (want ? "on" : "off")).then(stpLoad).catch(function() {})
        });
});
(function() {
    var sel = $("stpprio");
    for (var i = 0; i < 16; i++) sel.appendChild(h("option", {
        value: String(i),
        text: i + " (" + (i * 4096) + ")"
    }));
})();
$("stpcntd").addEventListener("toggle", function() {
    if (this.open) stpLoad()
});
function rlLoad() {
    return getJSON("/rldp.json").then(function(s) {
        var en = $("rlen");
        if (document.activeElement !== en) en.checked = !!s.on;
        var ports = byPort(s.ports),
            tb = $("rltable").tBodies[0];
        var sig = ports.map(function(p) {
            return p.portNum
        }).join();
        if (tb.dataset.sig !== sig) {
            tb.dataset.sig = sig;
            tb.innerHTML = "";
            ports.forEach(function(p) {
                var n = p.portNum,
                    tr = tb.insertRow();
                tr.insertCell().textContent = n;
                tr.insertCell().appendChild(h("label", {
                    class: "switch"
                }, [
                    h("input", {
                        type: "checkbox",
                        id: "rlc" + n,
                        onchange: function() {
                            postCmd("rldp " + n + " " + (this.checked ? "on" : "off")).then(rlLoad).catch(function() {});
                        }
                    }), h("i")
                ]));
                tr.insertCell().id = "rls" + n;
            });
        }
        ports.forEach(function(p) {
            var n = p.portNum;
            $("rlc" + n).checked = !!p.en;
            $("rls" + n).innerHTML = !s.on || !p.en ? "-" : p.blk ? badge(t("rl_blocked", {
                n: p.blk
            }), "bad") : p.loop ? badge(t("rl_loop")) : badge(t("rl_ok"), "ok");
        });
    }).catch(function() {});
}
$("rlen").addEventListener("change", function() {
    postCmd("rldp " + (this.checked ? "on" : "off")).then(rlLoad).catch(function() {});
});
var stpPoller = new Poller(stpLoad, 3000),
    rlPoller = new Poller(rlLoad, 3000);
tabHooks.stp = {
    enter: function() {
        stpPoller.start();
        rlPoller.start()
    },
    leave: function() {
        stpPoller.stop();
        rlPoller.stop()
    }
};

var MIB = [
    "Interface in Octets", 8, "", 0, "Interface out Octets", 8, "", 0,
    "Interface in Unicast Pkts", 8, "", 0, "Interface in Multicast Pkts", 8, "", 0,
    "Interface in Broadcast Pkts", 8, "", 0, "Interface out Unicast Pkts", 8, "", 0,
    "Interface out Multicast Pkts", 8, "", 0, "Interface out Broadcast Pkts", 8, "", 0,
    "Interface out discards", 4, "802.1d Tp Port in discards", 4,
    "802.3 Single collision frames", 4, "802.3 Multi collision frames", 4,
    "802.3 Deferred transmissions", 4, "802.3 Late collisions", 4,
    "802.3 Excessive collisions", 4, "802.3 Symbol errors", 4,
    "802.3 Control in unknown opcodes", 4, "802.3 In Pause frames", 4,
    "802.3 Out Pause frames", 4, "Ether drop events", 4,
    "TX Ether Broadcast Pkts", 4, "TX Ether Multicast Pkts", 4,
    "TX Ether CRC Align errors", 4, "RX Ether CRC Align errors", 4,
    "TX Ether Undersized Pkts", 4, "RX Ether Undersized Pkts", 4,
    "TX Ether Oversized Pkts", 4, "RX Ether Oversized Pkts", 4,
    "TX Ether Fragments", 4, "RX Ether fragments", 4,
    "TX Ether Jabbers", 4, "RX Ether Jabbers", 4,
    "TX Ether Collisions", 4, "TX Ether Pkts 64 Octets", 4, "RX Ether Pkts 64 Octets", 4,
    "TX Ether 65-127 Octets", 4, "RX Ether 65-127 Octets", 4,
    "TX Ether Pkts 128-255 Octets", 4, "RX Ether Pkts 128-255 Octets", 4,
    "TX Ether Pkts 256-511 Octets", 4, "RX Ether Pkts 256-511 Octets", 4,
    "TX Ether Pkts 512-1023 Octets", 4, "RX Ether Pkts 512-1023 Octets", 4,
    "TX Ether Pkts 1024-1518 Octets", 4, "RX Ether Pkts 1024-1518 Octets", 4,
    "", 4, "RX Ether Undersized Drop Pkts", 4,
    "TX Ether Pkts >1518 Octets", 4, "RX Ether Pkts >1518 Octets", 4,
    "TX Ether Pkts too large", 4, "RX Ether Pkts too large", 4,
    "TX Ether Flexible Octets Set 1", 4, "RX Ether Flexible Octets Set 1", 4,
    "TX Ether Flexible Octets CRC Set 1", 4, "RX Ether Flexible Octets CRC Set 1", 4,
    "TX Ether Flexible Octets Set 0", 4, "RX Ether Flexible Octets Set 0", 4,
    "TX Ether Flexible Octets CRC Set 0", 4, "RX Ether Flexible Octets CRC Set 0", 4,
    "Length Field Errors", 4, "False Carriers", 4, "Undersized Octets", 4, "Framing Errors", 4,
    "", 4, "RX MAC Discards", 4, "RX MAC IPG Short Drop", 4, "", 4,
    "802.1d TP Learned Entry Discards", 4,
    "Egress Queue 7 Dropped Pkts", 4, "Egress Queue 6 Dropped Pkts", 4,
    "Egress Queue 5 Dropped Pkts", 4, "Egress Queue 4 Dropped Pkts", 4,
    "Egress Queue 3 Dropped Pkts", 4, "Egress Queue 2 Dropped Pkts", 4,
    "Egress Queue 1 Dropped Pkts", 4, "Egress Queue 0 Dropped Pkts", 4,
    "Egress Queue 7 Out Pkts", 4, "Egress Queue 6 Out Pkts", 4,
    "Egress Queue 5 Out Pkts", 4, "Egress Queue 4 Out Pkts", 4,
    "Egress Queue 3 Out Pkts", 4, "Egress Queue 2 Out Pkts", 4,
    "Egress Queue 1 Out Pkts", 4, "Egress Queue 0 Out Pkts", 4,
    "TX Good Counter", 8, "", 0, "RX Good Counter", 8, "", 0,
    "RX Error Counter", 4, "TX Error Counter", 4,
    "TX Good Counter PHY", 8, "", 0, "RX Good Counter PHY", 8, "", 0,
    "RX Error Counter PHY", 4, "TX Error Counter PHY", 4,
];
/* counters.json returns 64-bit hex words; two 32-bit counters share one word */
function decodeCounters(s) {
    var out = [];
    for (var i = 0; i < MIB.length; i += 4) {
        if (MIB[i] === "" && MIB[i + 1] === 8) continue;
        var w = BigInt(s[i / 4] || "0x0");
        if (MIB[i + 1] === 8) out.push([MIB[i], w]);
        else {
            if (MIB[i] !== "") out.push([MIB[i], w >> 32n]);
            if (MIB[i + 2] !== "") out.push([MIB[i + 2], w & 4294967295n]);
        }
    }
    return out;
}
var ctrPoll = null;

function showCounters(i) {
    var body = h("div");
    var bar = h("div", {
        style: "display:flex;gap:12px;align-items:center;margin-bottom:10px"
    });
    var nz = h("input", {
        type: "checkbox",
        checked: ""
    });
    var auto = h("input", {
        type: "checkbox"
    });
    bar.appendChild(h("label", null, [nz, document.createTextNode(" " + t("st_nonzero"))]));
    bar.appendChild(h("label", null, [auto, document.createTextNode(" " + t("st_autoref"))]));
    var wrap = h("div", {
        class: "scrollx"
    });
    body.appendChild(bar);
    body.appendChild(wrap);

    function load() {
        return getJSON("/counters.json?port=" + (i + 1)).then(function(s) {
            var rows = decodeCounters(s);
            var tb = h("table", {
                class: "t"
            });
            tb.appendChild(h("tr", null, [h("th", {
                text: t("st_counter")
            }), h("th", {
                class: "num",
                text: t("st_value")
            })]));
            rows.forEach(function(r) {
                if (nz.checked && r[1] === 0n) return;
                tb.appendChild(h("tr", null, [h("td", {
                    text: r[0]
                }), h("td", {
                    class: "num mono",
                    text: r[1].toString()
                })]));
            });
            wrap.innerHTML = "";
            wrap.appendChild(tb);
        });
    }
    nz.addEventListener("change", load);
    if (ctrPoll) ctrPoll.stop();
    ctrPoll = new Poller(function() {
        return auto.checked ? load() : Promise.resolve()
    }, 2500);
    ctrPoll.start();
    load().catch(function() {
        wrap.textContent = t("st_fail")
    });
    modal(t("c_port") + " " + (i + 1) + ": " + t("st_counters"), body,
        [h("button", {
                class: "ctl",
                text: t("c_refresh"),
                onclick: function() {
                    load()
                }
            }),
            h("button", {
                class: "ctl pri",
                text: t("c_close"),
                onclick: function() {
                    ctrPoll.stop();
                    closeModal()
                }
            })
        ]);
}

function statsStatus() {
    var tb = $("stable").tBodies[0];
    if (tb.rows.length !== S.n) {
        tb.innerHTML = "";
        for (var i = 0; i < S.n; i++)(function(i) {
            var tr = tb.insertRow();
            for (var c = 0; c < 7; c++) tr.insertCell().className = c >= 3 ? "num" : "";
            tr.insertCell().appendChild(h("button", {
                class: "ctl",
                text: t("st_details"),
                onclick: function() {
                    showCounters(i)
                }
            }));
        })(i);
    }
    S.ports.forEach(function(p) {
        var r = tb.rows[p.port - 1];
        if (!r) return;
        r.cells[0].textContent = p.port;
        r.cells[1].textContent = p.name || "";
        r.cells[2].innerHTML = linkBadge(p);
        r.cells[3].textContent = BigInt(p.txG).toString();
        r.cells[4].textContent = BigInt(p.txB).toString();
        r.cells[5].textContent = BigInt(p.rxG).toString();
        r.cells[6].textContent = BigInt(p.rxB).toString();
    });
}
tabHooks.stats = {
    leave: function() {
        if (ctrPoll) ctrPoll.stop()
    },
    status: statsStatus,
};

function rangeStr(list) {
    if (!list.length) return "-";
    var parts = [],
        s = list[0],
        e = list[0];
    for (var i = 1; i <= list.length; i++) {
        if (list[i] === e + 1) {
            e = list[i];
            continue
        }
        parts.push(s === e ? String(s) : s + "-" + e);
        s = e = list[i];
    }
    return parts.join(", ");
}

var vlanRun = null, vlanNext = null;

function vlanRefresh() {
    if (!vlanRun)
        return vlanRun = vlanFill().finally(function() {
            vlanRun = null;
        });
    if (!vlanNext)
        vlanNext = vlanRun.catch(function() {}).then(function() {
            vlanNext = null;
            return vlanRefresh();
        });
    return vlanNext;
}

function vlanFill() {
    var tb = $("vtable").tBodies[0];
    tb.style = "cursor:pointer;"
    return getJSON("/vlanlist.json").then(function(d) {
        var vl = d.vlan || [];
        $("vmgmtcur").dataset.id = d.mgmt;
        $("vempty").style.display = vl.length ? "none" : "";
        tb.innerHTML = "";
        var p = Promise.resolve();
        vl.forEach(function(v) {
            p = p.then(function() {
                return getJSON("/vlan.json?vid=" + v.id).catch(function() {
                    return null
                })
            }).then(function(d) {
                var tr = tb.insertRow();
                tr.onclick = function(e) {
                    e.preventDefault();
                    vlanLoad(v.id);
                };
                var l = h("a", {
                    href: "#vlan",
                    text: String(v.id) + ($("vmgmtcur").dataset.id == v.id ? " (" + t("v_mgmt") + ")" : ""),
                    "data-id": v.id,
                    "data-name": v.name
                });
                tr.insertCell().appendChild(l);
                tr.insertCell().textContent = v.name || "";
                if (!d) {
                    for (var c = 0; c < 4; c++) tr.insertCell().textContent = "?";
                } else {
                    tr.insertCell().textContent = rangeStr(d.tagged_members.concat(d.untagged_members).sort());
                    tr.insertCell().textContent = rangeStr(d.tagged_members);
                    tr.insertCell().textContent = rangeStr(d.untagged_members);
                    tr.insertCell().textContent = rangeStr(d.pvid);
                    l.dataset.t = d.tagged_members;
                    l.dataset.u = d.untagged_members;
                }
                var act = tr.insertCell();
                act.onclick = function(e) {
                    e.stopPropagation()
                };
                act.appendChild(h("button", {
                    class: "ctl",
                    text: t("v_rename"),
                    title: t("v_rename_t"),
                    onclick: function() {
                        var body = h("div");
                        body.appendChild(h("p", null, [
                            h("label", {
                                class: "row"
                            }, [
                                h("span", {
                                    class: "lb",
                                    "data-i18n": "c_name"
                                }, [document.createTextNode(t("c_name"))]),
                                h("input", {
                                    id: "nvlrename",
                                    class: "in",
                                    size: "12",
                                    maxlength: "15",
                                    "data-i18n-p": "v_optional",
                                    value: (v.name || "")
                                })
                            ])
                        ]));
                        modal("Rename VLAN " + v.id, body, [h("button", {
                            class: "ctl pri",
                            text: t("v_rename_t"),
                            onclick: function() {
                                if (!validVlanName($("nvlrename").value)) return;
                                postCmd(vlan2str(v.id, $("nvlrename").value, mySplit(l.dataset.t), mySplit(l.dataset.u))).then(function() {
                                    closeModal();
                                    vlanRefresh()
                                });
                            }
                        })]);
                    },
                }));
                if (v.id == $("vmgmtcur").dataset.id) {
                    act.appendChild(h("span", {
                        class: "ctl",
                        title: t("v_mgmt_tt"),
                        class: "hint",
                        style: "color: var(--fg2); font-size: 150%; padding-left: 10px;"
                    }, [document.createTextNode("\u{1F6C8}")]));
                } else {
                    act.appendChild(h("button", {
                        class: "ctl",
                        text: "\u2715",
                        title: t("v_del_t"),
                        style: "margin-left: 5px;",
                        onclick: function() {
                            confirmModal(t("v_del_q", {
                                n: v.id
                            }), t("v_del_d"), function() {
                                postCmd("vlan " + v.id + " d").then(vlanRefresh).catch(function() {});
                            });
                        }
                    }));
                }
            }).catch(function() {});
        });
        return p;
    });
}

function buildVlanEdit() {
    var tb = $("vedit").tBodies[0];
    if (tb.rows.length || !S.n) return;
    var hd = tb.insertRow();
    hd.insertCell().className = "mut";
    var rN = tb.insertRow();
    rN.insertCell().textContent = t("c_name");
    var rM = tb.insertRow();
    rM.insertCell().textContent = t("v_member");
    var rP = tb.insertRow();
    rP.insertCell().textContent = t("v_pvid");
    for (var p = 1; p <= S.n; p++)(function(p) {
        hd.insertCell().innerHTML = '<b>' + p + '</b>';
        var seg = h("span", {
            class: "seg",
            id: "vm" + p
        });
        ["-", "U", "T"].forEach(function(s, ix) {
            seg.appendChild(h("button", {
                text: s,
                "data-v": ix,
                onclick: function() {
                    seg.querySelectorAll("button").forEach(function(b) {
                        b.classList.remove("on")
                    });
                    this.classList.add("on");
                }
            }));
        });
        seg.children[0].classList.add("on");
        rN.insertCell().appendChild(document.createTextNode((S.ports.filter(x => x.port == p)[0]).name));
        rM.insertCell().appendChild(seg);
        rP.insertCell().appendChild(h("span", {
            id: "vp" + p
        }));
    })(p);
}

function segVal(p) {
    return Number($("vm" + p).querySelector("button.on").getAttribute("data-v"));
}

function segSet(p, v) {
    $("vm" + p).querySelectorAll("button").forEach(function(b, i) {
        b.classList.toggle("on", i === v)
    });
}

function vlanLoad(vid) {
    if (!vid || vid < 1 || vid > 4094) {
        toast(t("v_vid_err"), "err");
        return;
    }
    getJSON("/vlan.json?vid=" + vid).then(function(d) {
        $("vtitle").innerText = "VLAN " + vid + (d.name ? " (" + (d.name) + ")" : "");
        $("vtitle").dataset.id = vid;
        $("vtitle").dataset.name = d.name;
        for (var p = 1; p <= S.n; p++) {
            var setVal = 0;
            if(d.untagged_members.includes(p)){setVal = 1;}
            if(d.tagged_members.includes(p)){setVal = 2;}
            segSet(p, setVal);
            $("vp" + p).innerText = d.pvid.includes(p) ? "Y" : "N";
        }
        $("vmgmtpromote").checked = ($("vmgmtcur").dataset.id == vid);
        toast(t("v_loaded", {
            n: vid
        }), "ok");
        for (const vlanRow of $("vtable").tBodies[0].rows) {
            vlanRow.className = vlanRow.firstChild.firstChild.dataset.id == vid ? "sel" : "";
        }
    }).catch(function() {
        toast(t("v_notfound", {
            n: vid
        }), "err")
    });
}

function vlan2str(i, n, t, u) {
    return ("vlan " + i + (n ? " " + n : "") + " " + t.map((x) => x + "t").concat(u).join(" ")).trim();
}

function pvidcmd(i, p) {
    return "pvid " + p + " " + i;
}

function mySplit(a) {
    if (a.trim() == "") return [];
    return a.trim().split(",");
}

function vlanApply() {
    var vid = $("vtitle").dataset.id;
    var vname = $("vtitle").dataset.name;
    if (!vid || vid < 1 || vid > 4094) {
        toast(t("v_vid_err"), "err");
        return;
    }
    var top_cmds = [],
        tail_cmds = [],
        vlansPerPort = [],
        thisVlanInStructure = {
            id: vid,
            tagged: [],
            untagged: []
        };
    for (var p = 1; p <= S.n; p++) {
        var v = segVal(p);
        vlansPerPort[p] = {
            t: [],
            u: []
        };
        if (v === 1) {
            thisVlanInStructure.untagged.push(p);
            vlansPerPort[p].u.push(vid);
        } else if (v === 2) {
            thisVlanInStructure.tagged.push(p);
            vlansPerPort[p].t.push(vid);
        }
    }
    if (thisVlanInStructure.tagged.length + thisVlanInStructure.untagged.length == 0) {
        toast(t("v_nomember"), "err");
        return;
    }
    for (const vlanRow of $("vtable").tBodies[0].rows) {
        var rowData = vlanRow.firstChild.firstChild.dataset,
            rowUntagged = mySplit(rowData.u),
            rowTagged = mySplit(rowData.t);
        if (rowData.id == vid) continue;
        for (const newVlanPort of thisVlanInStructure.untagged) {
            if (rowUntagged.includes("" + newVlanPort)) rowUntagged.splice(rowUntagged.indexOf("" + newVlanPort), 1);
        }
        for (const rut of rowUntagged) {
            vlansPerPort[rut].u.push(rowData.id);
        }
        for (const rt of rowTagged) {
            vlansPerPort[rt].t.push(rowData.id)
        }
        top_cmds.push(vlan2str(rowData.id, rowData.name, rowTagged, rowUntagged));
    }
    tail_cmds.push(vlan2str(vid, vname, thisVlanInStructure.tagged, thisVlanInStructure.untagged));

    for (p in vlansPerPort) {
        /*park all ports with only tagged membership*/
        if (vlansPerPort[p].u.length == 0 && vlansPerPort[p].t.length > 0) {
            tail_cmds.push(pvidcmd(0, p));
        }
    }
    for (const up of thisVlanInStructure.untagged) {
        tail_cmds.push(pvidcmd(vid, up));
    }
    if ($("vmgmtpromote").checked) {
        /*must be the last command*/
        tail_cmds.push("vlan " + vid + " mgmt");
    }
    var cmd = top_cmds.concat(tail_cmds);
    postCmd(cmd.join("\n"), true).then(function() {
        toast(t("t_cmds", {
            n: cmd.length
        }), "ok")
    }).then(vlanRefresh).catch(function() {}).then(function() {
        vlanLoad(vid)
    });
}
$("vapply").addEventListener("click", vlanApply);
$("vlan_add").addEventListener("click", function() {
    var body = h("div");
    body.appendChild(h("p", null, [
        h("label", {
            class: "row"
        }, [
            h("span", {
                class: "lb",
                "data-i18n": "v_vid"
            }, [document.createTextNode(t("v_vid"))]),
            h("input", {
                id: "nvlid",
                class: "in sm",
                type: "number",
                min: "1",
                max: "4094"
            })
        ])
    ]));
    body.appendChild(h("p", null, [
        h("label", {
            class: "row"
        }, [
            h("span", {
                class: "lb",
                "data-i18n": "c_name"
            }, [document.createTextNode(t("c_name"))]),
            h("input", {
                id: "nvlname",
                class: "in",
                size: "12",
                maxlength: "15",
                "data-i18n-p": "v_optional"
            })
        ])
    ]));
    modal("Add VLAN", body, [h("button", {
        class: "ctl pri",
        text: t("v_add"),
        onclick: addVlan
    })]);
});

function validVlanName(n) {
    if (n && (!/^[a-zA-Z]\w*$/.test(n) || n == "d" || n == "mgmt")) {
        toast(t("v_name_err"), "err");
        return false;
    }
    return true;
}

function addVlan() {
    var vid = parseInt($("nvlid").value, 10);
    if (!(vid >= 1 && vid <= 4094)) {
        toast(t("v_vid_err"), "err");
        return;
    }
    for (const r of $("vtable").tBodies[0].rows) {
        if (r.firstChild.firstChild.dataset.id == vid) {
            toast(t("v_vid_dup"), "err");
            return;
        }
    }
    var name = $("nvlname").value;
    if (!validVlanName(name)) return false;
    var cmd = "vlan " + vid + (name ? " " + name : "");
    postCmd(cmd).then(function() {
        closeModal();
        vlanRefresh().then(function() {
            vlanLoad(vid)
        });
    }).catch(function() {});
}
tabHooks.vlan = {
    enter: function() {
        needPorts(function() {
            buildVlanEdit();
            vlanRefresh().catch(function() {}).then(function() {
                VlanInit();
            })
        })
    },
};

function VlanInit() {
    vlanLoad($("vtable").tBodies[0].firstChild.firstChild.firstChild.dataset.id)
};
var l2Rows = [],
    l2SortCol = "pport",
    l2SortDir = 1,
    l2Gen = 0;

function l2Load() {
    var seen = {},
        all = [],
        idx = 0,
        guard = 0,
        gen = ++l2Gen;

    function step() {
        return getJSON("/l2.json?idx=" + idx).then(function(s) {
            if (gen !== l2Gen) throw new Error("stale");
            if (!s.length) return all;
            var wrapped = false;
            s.forEach(function(e) {
                e.idx = parseInt(e.idx, 16);
                if (seen[e.idx]) {
                    wrapped = true;
                    return;
                }
                seen[e.idx] = 1;
                e.vlan = parseInt(e.vlan, 16);
                e.stat = e.type === "s";
                e.pport = e.port === 0 ? "CPU" : e.port;
                e.where = e.lag ? "LAG" + e.lag : String(e.pport);
                all.push(e);
            });
            if (wrapped || ++guard > 140) return all;
            idx = s[s.length - 1].idx + 1;
            return step();
        });
    }
    return step();
}

function l2Key(e) {
    if (l2SortCol === "pport") {
        if (e.pport === "CPU") return 1e6;
        return e.lag ? 1000 + e.lag : Number(e.pport);
    }
    if (l2SortCol === "vlan") return e.vlan;
    if (l2SortCol === "stat") return e.stat ? 1 : 0;
    return e.mac;
}

function l2Fetch() {
    $("l2count").textContent = t("l2_loading");
    return l2Load().then(function(all) {
        l2Rows = all;
        l2Render();
    }).catch(function(e) {
        if (e.message !== "stale") $("l2count").textContent = t("l2_failed")
    });
}

function l2Render() {
    var f = $("l2filter").value.toLowerCase();
    var tb = $("l2table").tBodies[0];
    tb.innerHTML = "";
    var rows = l2Rows.slice().sort(function(a, b) {
        var x = l2Key(a),
            y = l2Key(b);
        return ((x > y) - (x < y)) * l2SortDir || ((a.mac > b.mac) - (a.mac < b.mac));
    });
    $("l2table").querySelectorAll("th[data-sort]").forEach(function(th) {
        th.querySelector(".arrow").textContent = th.dataset.sort === l2SortCol ? (l2SortDir > 0 ? " \u25b2" : " \u25bc") : "";
    });
    var shown = 0;
    rows.forEach(function(e) {
        var ty = t(e.stat ? "l2_static" : "l2_learned");
        var hay = (e.mac + " " + e.vlan + " " + e.where + " " + ty).toLowerCase();
        if (f && hay.indexOf(f) < 0) return;
        shown++;
        var tr = tb.insertRow();
        tr.insertCell().textContent = e.where;
        tr.insertCell().className = "mono";
        tr.cells[1].textContent = e.mac;
        tr.insertCell().textContent = e.vlan;
        tr.insertCell().textContent = ty;
        var dc = tr.insertCell();
        if (e.pport !== "CPU") dc.appendChild(h("button", {
            class: "ctl",
            text: "\u2715",
            title: t("l2_del_t"),
            onclick: function() {
                getJSON("/l2_del.json?idx=" + e.idx).then(function() {
                    l2Rows = l2Rows.filter(function(x) {
                        return x !== e
                    });
                    l2Render();
                }).catch(function() {});
            }
        }));
    });
    $("l2count").textContent = shown + " / " + l2Rows.length + " " + t("l2_entries");
}
$("l2table").querySelectorAll("th[data-sort]").forEach(function(th) {
    th.addEventListener("click", function() {
        var c = th.dataset.sort;
        l2SortDir = (c === l2SortCol) ? -l2SortDir : 1;
        l2SortCol = c;
        l2Render();
    });
});
$("l2filter").addEventListener("input", l2Render);
$("l2refresh").addEventListener("click", function() {
    l2Fetch()
});
$("l2flush").addEventListener("click", function() {
    confirmModal(t("l2_flush_q"), "", function() {
        postCmd("l2 forget").then(function() {
            setTimeout(l2Fetch, 500)
        }).catch(function() {});
    });
});
tabHooks.l2 = {
    enter: function() {
        needPorts(function() {
            l2Fetch()
        })
    },
    leave: function() {
        l2Gen++
    }
};

function buildMirror() {
    var sel = $("mport");
    if (sel.options.length) return;
    for (var p = 1; p <= S.n; p++) sel.appendChild(h("option", {
        value: p,
        text: t("c_port") + " " + p
    }));
    var tb = $("mtable").tBodies[0];
    var hd = tb.insertRow();
    hd.insertCell().className = "mut";
    var r = tb.insertRow();
    r.insertCell().textContent = t("m_mirror");
    for (var q = 1; q <= S.n; q++)(function(q) {
        hd.insertCell().innerHTML = "<b>" + q + "</b>";
        var seg = h("span", {
            class: "seg",
            id: "mm" + q
        });
        ["-", "RX", "TX", t("m_both")].forEach(function(s, ix) {
            seg.appendChild(h("button", {
                text: s,
                "data-v": ix,
                onclick: function() {
                    seg.querySelectorAll("button").forEach(function(b) {
                        b.classList.remove("on")
                    });
                    this.classList.add("on");
                }
            }));
        });
        seg.children[0].classList.add("on");
        r.insertCell().appendChild(seg);
    })(q);
}

function mirrorLoad() {
    return getJSON("/mirror.json").then(function(m) {
        $("mstate").textContent = t(m.enabled ? "m_active" : "c_off");
        $("mstate").className = "badge " + (m.enabled ? "ok" : "");
        if (m.enabled) $("mport").value = m.mirrorPort;
        for (var p = 1; p <= S.n; p++) {
            var v = (m.mirror_rx.includes(p) ? 1 : 0) + (m.mirror_tx.includes(p) ? 2: 0);
            $("mm" + p).querySelectorAll("button").forEach(function(b, i) {
                b.classList.toggle("on", i === v)
            });
        }
    });
}
$("mapply").addEventListener("click", function() {
    var mp = $("mport").value,
        cmd = "mirror " + mp,
        any = false;
    for (var p = 1; p <= S.n; p++) {
        if (String(p) === mp) continue;
        var v = Number($("mm" + p).querySelector("button.on").getAttribute("data-v"));
        if (v === 1) {
            cmd += " " + p + "r";
            any = true;
        } else if (v === 2) {
            cmd += " " + p + "t";
            any = true;
        } else if (v === 3) {
            cmd += " " + p;
            any = true;
        }
    }
    if (!any) {
        toast(t("m_none"), "err");
        return;
    }
    postCmd(cmd).then(mirrorLoad).catch(function() {});
});
$("moff").addEventListener("click", function() {
    postCmd("mirror off").then(mirrorLoad).catch(function() {});
});
tabHooks.mirror = {
    enter: function() {
        needPorts(function() {
            buildMirror();
            mirrorLoad().catch(function() {})
        })
    }
};

var isoAllow = [];

function isoBox(r, c) {
    return $("iso" + r + "_" + c)
}

function isoMark() {
    for (var r = 1; r <= S.n; r++) {
        var full = true;
        for (var c = 1; c <= S.n + 1; c++) {
            var b = isoBox(r, c);
            if (b && !b.checked) full = false;
        }
        $("isoh" + r).style.color = full ? "" : "var(--bad)";
    }
}

function isoTouch() {
    $("isotbl").dataset.dirty = "1";
    isoMark()
}

function isoTh(row, txt, attrs) {
    var e = h("th", attrs);
    e.textContent = txt;
    row.appendChild(e);
    return e
}

function buildIso() {
    var tb = $("isotbl");
    if (tb.tBodies[0].rows.length) return;
    var h1 = tb.tHead.insertRow(),
        h2 = tb.tHead.insertRow();
    isoTh(h1, t("iso_from"), {
        rowspan: "2"
    });
    isoTh(h1, t("iso_to"), {
        colspan: String(S.n),
        style: "text-align:center"
    });
    isoTh(h1, "CPU", {
        rowspan: "2"
    });
    for (var c = 1; c <= S.n; c++) isoTh(h2, String(c), {
        style: "text-align:center"
    });
    for (var r = 1; r <= S.n; r++) {
        var tr = tb.tBodies[0].insertRow();
        isoTh(tr, String(r), {
            id: "isoh" + r
        });
        for (c = 1; c <= S.n + 1; c++) {
            var td = tr.insertCell();
            td.style.textAlign = "center";
            if (r === c) {
                td.className = "mut";
                td.textContent = "\u2022";
                continue;
            }
            td.appendChild(h("input", {
                type: "checkbox",
                id: "iso" + r + "_" + c,
                onchange: isoTouch
            }));
        }
    }
}

function isoLoad() {
    return getJSON("/isolation.json").then(function(s) {
        isoAllow = s;
        if ($("isotbl").dataset.dirty) return;
        s.forEach(function(e) {
            for (var c = 1; c <= S.n; c++) {
                var b = isoBox(e.port, c);
                if (b) b.checked = e.allow.includes(c);
            }
            var cpu = isoBox(e.port, S.n + 1);
            if (cpu) cpu.checked = e.allow.includes(0);
        });
        isoMark();
    });
}

function isoArray(r) {
    var m = [];
    for (var c = 1; c <= S.n; c++) {
        var b = isoBox(r, c);
        if (r === c || (b && b.checked)) { m.push(c); }
    }
    var cpu = isoBox(r, S.n + 1);
    if (cpu && cpu.checked) { m.push(0); }
    return m;
}
$("isoapply").addEventListener("click", function() {
    var cmds = [];
    for (var r = 1; r <= S.n; r++) {
        var cur = [];
        isoAllow.forEach(function(e) {
            if (e.port === r) cur = e.allow;
        });

        if (isoArray(r).sort().join(",") === cur.sort().join(",")) continue;

        var cmd = "isolate " + r;
        for (var c = 1; c <= S.n; c++) {
            var b = isoBox(r, c);
            if (r === c || (b && b.checked)) cmd += " " + c;
        }
        var cpu = isoBox(r, S.n + 1);
        if (cpu && cpu.checked) cmd += " 0";
        cmds.push(cmd);
    }
    delete $("isotbl").dataset.dirty;
    if (!cmds.length) {
        isoLoad().catch(function() {});
        return;
    }
    postCmds(cmds).then(isoLoad).catch(function() {});
});
$("isoall").addEventListener("click", function() {
    for (var r = 1; r <= S.n; r++)
        for (var c = 1; c <= S.n + 1; c++) {
            var b = isoBox(r, c);
            if (b) b.checked = true;
        }
    isoTouch();
});
tabHooks.isolate = {
    enter: function() {
        needPorts(function() {
            buildIso();
            isoLoad().catch(function() {})
        })
    }
};

function lagRefreshPortLocks(lagPortOwner) {
    for (var g = 1; g <= 4; g++) {
        for (var p = 1; p <= S.n; p++) {
            var cb = $("lg" + g + "p" + p);
            if (lagPortOwner[p] !== 0 && lagPortOwner[p] !== g) {
              cb.checked = false;
              cb.disabled = true;
            } else {
              cb.disabled = false;
            }
        }
    }
}

var HASHF = ["spa", "smac", "dmac", "sip", "dip", "sport", "dport"];
function buildLag() {
    var w = $("lagwrap");
    if (w.children.length) return;
    for (var g = 1; g <= 4; g++)(function(g) {
        var card = h("div", { class: "card" });
        card.appendChild(h("h2", { text: "LAG " + g }));
        var mr = h("div", { style: "display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px", class: "small" });
        mr.appendChild(h("span", { class: "mut", text: t("lag_mode") }));
        var ms = h("select", { class: "in", id: "lgm" + g });
        ms.appendChild(h("option", { value: "static", text: t("lag_static") }));
        ms.appendChild(h("option", { value: "lacp", text: "LACP" }));
        ms.addEventListener("change", function() {
            $("lgs" + g).textContent = ms.value === "lacp" ? t("lacp_hint") : ""
        });
        mr.appendChild(ms);
        mr.appendChild(h("span", { class: "small mono", id: "lgs" + g, style: "display:inline-blocck;margin-left:10px"}));
        card.appendChild(mr);
        var pr = h("div", { style: "display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px", class: "small"});
        pr.appendChild(h("span", { class: "mut", text: t("c_port") + ":" }));
        for (var p = 1; p <= S.n; p++) {
            pr.appendChild(h("label", null, [
                h("input", {type: "checkbox",id: "lg" + g + "p" + p}), 
                document.createTextNode(" " + p + " "),
            ]))
        };
        card.appendChild(pr);
        
        var hr = h("div", { style: "display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px", class: "small" });
        hr.appendChild(h("span", { class: "mut", text: t("lag_hash") }));
        HASHF.forEach(function(f) {
            hr.appendChild(h("label", null, [h("input", {
                type: "checkbox",
                id: "lg" + g + "h" + f
            }), document.createTextNode(" " + f + " ")]));
        });
        card.appendChild(hr);
        card.appendChild(h("button", { class: "ctl pri", text: t("c_apply"),
            onclick: function() {
                lagApply(g)
            }
        }));
        card.addEventListener("change", function() { card.dataset.dirty = "1" });
        w.appendChild(card);
    })(g);
}

var lacpCfg = [0, 0, 0, 0, 0];
function lagLoad() {
    return getJSON("/lag.json").then(function(s) {
        var lagPortOwner = Array(S.n + 1).fill(0);
        s.lags.forEach(function(l) {
            var g = l.lagNum + 1;
            l.members.forEach(function(p) {
                lagPortOwner[p] = g;
            })
        });
        s.lags.forEach(function(l) {
            var g = l.lagNum + 1;
            if ($("lgm" + g).closest(".card").dataset.dirty) return;
            for (var p = 1; p <= S.n; p++) {
                $("lg" + g + "p" + p).checked = lagPortOwner[p]===g;
            };
            
            $("lgm" + g).value = l.type;
            $("lgs" + g).textContent = l.type == "lacp" ? t("lacp_agg") + " " + (l.valid ? l.aggregator : "(" + t("lacp_neg") + ")") + ", " + t("lacp_members") + " " + l.active_members.join(" ") : "";
            lacpCfg[g] = l.type=="lacp";
            var hash = parseInt(l.hash, 16);
            HASHF.forEach(function(f, i) {
                $("lg" + g + "h" + f).checked = !!((hash >> i) & 1)
            });
        });
        lagRefreshPortLocks(lagPortOwner);
        
        var tb = $("lacptbl").tBodies[0];
        tb.innerHTML = "";
        s.ports.forEach(function(p) {
            if (p.lag === 255) return;
            var tr = tb.insertRow();
            [p.p, p.lag + 1, p.a, p.pt, p.rs, parseInt(p.rx, 16), p.psys].forEach(function(v) {
                tr.insertCell().textContent = v
            });
        });
    });
}

function lagApply(g) {
    var lacp = $("lgm" + g).value === "lacp",
        cmd = "lag " + g + (lacp ? " lacp" : ""),
        n = 0,
        pre = [];
    delete $("lgm" + g).closest(".card").dataset.dirty;
    for (var p = 1; p <= S.n; p++)
        if ($("lg" + g + "p" + p).checked) {
            cmd += " " + p;
            n++;
        }
    if (!lacp && lacpCfg[g]) pre.push("lag " + g + " lacp off");
    if (lacp && !n) cmd = "lag " + g + " lacp off";
    if (!n && !lacp) {
        confirmModal(t("lag_clear_q", {
            n: g
        }), t("lag_clear_d"), function() {
            postCmds(pre.concat(["lag " + g + " d"])).then(lagLoad).catch(function() {console.error("ERROR LOADING LAG")});
        });
        return;
    }
    var hcmd = "laghash " + g,
        nh = 0;
    HASHF.forEach(function(f) {
        if ($("lg" + g + "h" + f).checked) {
            hcmd += " " + f;
            nh++;
        }
    });
    var cmds = pre.concat([cmd]);
    if (nh) cmds.push(hcmd);
    postCmds(cmds).then(lagLoad).catch(function() {});
}
var lagPoller = new Poller(function() {
    return lagLoad().catch(function() {})
}, 3000);
tabHooks.lag = {
    enter: function() {
        needPorts(function() {
            buildLag();
            lagPoller.start()
        })
    },
    leave: function() {
        lagPoller.stop()
    }
};

var LLDP_CAPS = [
    [1, "Other"],
    [2, "Repeater"],
    [4, "Bridge"],
    [8, "WLAN AP"],
    [16, "Router"],
    [32, "Telephone"],
    [64, "DOCSIS"],
    [128, "Station"]
];

function lldpCaps(c) {
    return LLDP_CAPS.filter(function(x) {
        return c & x[0]
    }).map(function(x) {
        return x[1]
    }).join(", ")
}

function lldpLoad() {
    return getJSON("/lldp.json").then(function(s) {
        $("lldp_en").checked = s.on;
        var tb = $("lldp_table").tBodies[0];
        tb.innerHTML = "";
        byPort(s.portStatus).forEach(function(p) {
            var tr = tb.insertRow();
            tr.insertCell().textContent = p.port;
            tr.insertCell().textContent = p.name;
            var sw = h("label", {
                class: "switch"
            }, [
                h("input", {
                    type: "checkbox",
                    onchange: function() {
                        postCmd("port " + p.port + " lldp " + (this.checked ? "permit" : "block"))
                            .then(function() {
                                setTimeout(lldpLoad, 300)
                            }).catch(function() {});
                    }
                }), h("i")
            ]);
            sw.firstChild.checked = p.permitted;
            tr.insertCell().appendChild(sw);
        });
        var nb = $("lldp_nb_table").tBodies[0];
        nb.innerHTML = "";
        (s.neighbors || []).sort(function(a, b) {
            return a.port - b.port
        }).forEach(function(n) {
            var tr = nb.insertRow();
            tr.insertCell().textContent = n.port;
            tr.insertCell().textContent = n.chassis;
            tr.insertCell().textContent = n.portId;
            tr.insertCell().textContent = n.sysName;
            tr.insertCell().textContent = n.portDesc || "";
            var ac = tr.insertCell();
            if (n.mgmtAddr) ac.appendChild(h("a", {
                href: "http://" + n.mgmtAddr,
                target: "_blank",
                rel: "noopener",
                text: n.mgmtAddr
            }));
            tr.insertCell().textContent = lldpCaps(n.caps);
            tr.insertCell().textContent = n.pvid || "-";
            tr.insertCell().textContent = n.mtu || "-";
            tr.insertCell().textContent = n.agg ? (n.agg === 2 ? t("c_yes") : t("c_no")) : "-";
            var wc = tr.insertCell();
            [
                [1, "lldp_w_mtu"],
                [2, "lldp_w_lag"],
                [4, "lldp_w_dup"]
            ].forEach(function(w) {
                if (n.warn & w[0]) wc.appendChild(h("span", {
                    class: "badge bad",
                    text: t(w[1])
                }));
            });
            tr.insertCell().textContent = n.ttl;
            tr.insertCell().textContent = t("lldp_s_ago", {
                s: n.age
            });
        });
    });
}

$("lldp_en").addEventListener("change", function() {
    var el = this;
    postCmd("lldp " + (el.checked ? "on" : "off")).catch(function() {
        el.checked = !el.checked
    });
});
var lldpPoller = new Poller(lldpLoad, 5000);
tabHooks.lldp = {
    enter: function() {
        lldpPoller.start()
    },
    leave: function() {
        lldpPoller.stop()
    }
};

/* /poe.json: one entry per RJ45 port, {port, admin, on, class, v, ma}, with
 * the voltage in V and the current in mA. */
function poeCmd(cmd, timeout) {
    return postCmd(cmd, false, timeout).then(function() {
        setTimeout(poeLoad, 500)
    });
}

function poeLoad() {
    return getJSON("/poe.json").then(function(list) {
        var tb = $("poe_table").tBodies[0];
        var total = 0;
        tb.innerHTML = "";
        list.forEach(function(p) {
            var w = p.on ? p.v * p.ma / 1000 : 0;
            var sp = (S.ports || []).filter(function(x) {
                return x.port === p.port
            })[0];
            var tr = tb.insertRow();
            total += w;
            tr.insertCell().textContent = sp ? portLabel(sp) : String(p.port);
            var sw = h("label", {
                class: "switch"
            }, [
                h("input", {
                    type: "checkbox",
                    onchange: function() {
                        var el = this;
                        if (el.checked) {
                            poeCmd("poe port " + p.port + " on").catch(function() {
                                el.checked = false
                            });
                            return;
                        }
                        el.checked = true;
                        confirmModal(t("poe_off_t", {
                            p: p.port
                        }), t("poe_off_q", {
                            p: p.port
                        }), function() {
                            el.checked = false;
                            poeCmd("poe port " + p.port + " off").catch(function() {
                                el.checked = true
                            });
                        });
                    }
                }), h("i")
            ]);
            sw.firstChild.checked = !!p.admin;
            tr.insertCell().appendChild(sw);
            tr.insertCell().appendChild(h("span", {
                class: p.cyc ? "badge warn" : p.on ? "badge ok" : "badge",
                text: p.cyc ? t("poe_cycling") : p.on ? t("c_yes") : t("c_no")
            }));
            [p.on ? String(p.class) : "-",
                p.on ? p.v + " V" : "-",
                p.on ? p.ma + " mA" : "-",
                p.on ? w.toFixed(1) + " W" : "-"
            ].forEach(function(v, i) {
                var c = tr.insertCell();
                c.textContent = v;
                if (i) c.className = "num";
            });
            /* The switch turns the port back on by itself (poe port <n>
             * cycle), so the restart completes even when the device is the
             * access point this page is reached through. */
            var cyc = tr.insertCell().appendChild(h("button", {
                class: "ctl",
                text: t("poe_cycle"),
                onclick: function() {
                    confirmModal(t("poe_cycle_t", {
                        p: p.port
                    }), t("poe_cycle_q", {
                        p: p.port
                    }), function() {
                        poeCmd("poe port " + p.port + " cycle").catch(function() {});
                    });
                }
            }));
            cyc.disabled = !p.admin || !!p.cyc;
        });
        $("poe_total").textContent = t("poe_total", {
            w: total.toFixed(1)
        });
    });
}

$("poe_all_on").addEventListener("click", function() {
    poeCmd("poe global on").catch(function() {});
});
$("poe_all_off").addEventListener("click", function() {
    confirmModal(t("poe_all_off"), t("poe_all_off_q"), function() {
        poeCmd("poe global off").catch(function() {});
    });
});
$("poe_reload").addEventListener("click", function() {
    confirmModal(t("poe_reload"), t("poe_reload_q"), function() {
        poeCmd("poe load", 30000).catch(function() {});
    });
});
var poePoller = new Poller(poeLoad, 5000);
tabHooks.poe = {
    enter: function() {
        poePoller.start()
    },
    leave: function() {
        poePoller.stop()
    }
};

function eeeLoad() {
    return getJSON("/eee.json").then(function(s) {
        var tb = $("etable").tBodies[0];
        tb.innerHTML = "";
        byPort(s).forEach(function(p) {
            var tr = tb.insertRow();
            tr.insertCell().textContent = p.port + (p.isSFP ? " (SFP)" : "");
            if (p.isSFP) {
                for (var c = 0; c < 3; c++) tr.insertCell().textContent = "-";
                tr.insertCell().textContent = t("e_na");
                return;
            }
            tr.insertCell().textContent = p.advertised.join(", ");
            tr.insertCell().textContent = p.linkPartner.join(", ");
            tr.insertCell().innerHTML = p.active ? badge(t("e_active"), "ok") : badge(t("e_idle"));
            var on = p.advertised.length != 0;
            var sw = h("label", { class: "switch" }, [
                h("input", {
                    type: "checkbox",
                    onchange: function() {
                        postCmd("eee " + (this.checked ? "on" : "off") + " " + p.port)
                            .then(function() {
                                setTimeout(eeeLoad, 300)
                            }).catch(function() {});
                    }
                }), h("i")
            ]);
            sw.firstChild.checked = on;
            tr.insertCell().appendChild(sw);
        });
    });
}
var eeePoller = new Poller(function() {
    return eeeLoad()
}, 4000);
tabHooks.eee = {
    enter: function() {
        eeePoller.start()
    },
    leave: function() {
        eeePoller.stop()
    }
};

function bwLoad() {
    return getJSON("/bandwidth.json").then(function(s) {
        var tb = $("btable").tBodies[0];
        tb.innerHTML = "";
        byPort(s).forEach(function(p) {
            var n = p.port;
            var iOn = p.iLimited, eOn = p.eLimited;
            var iM = (parseInt(p.iBW) * 16 / 1000),
                eM = (parseInt(p.eBW) * 16 / 1000);
            var tr = tb.insertRow();
            tr.insertCell().textContent = n;
            var icb = h("input", { type: "checkbox", id: "bwi" + n });
            icb.checked = iOn;
            tr.insertCell().appendChild(icb);
            var iin = h("input", {
                class: "in sm",
                id: "bwiv" + n,
                type: "number",
                min: "0.016",
                max: "10000",
                step: "any"
            });
            if (iOn) iin.value = +iM.toFixed(3);
            tr.insertCell().appendChild(iin);
            var msel = h("select", { class: "in", id: "bwm" + n }, [
                h("option", { value: "fc", text: t("bw_fc") }),
                h("option", { value: "drop", text: t("bw_drop") }),
            ]);
            msel.value = p.iAction;
            tr.insertCell().appendChild(msel);
            var ecb = h("input", { type: "checkbox", id: "bwe" + n });
            ecb.checked = eOn;
            tr.insertCell().appendChild(ecb);
            var ein = h("input", {
                class: "in sm",
                id: "bwev" + n,
                type: "number",
                min: "0.016",
                max: "10000",
                step: "any"
            });
            if (eOn) ein.value = +eM.toFixed(3);
            tr.insertCell().appendChild(ein);
            tr.insertCell().appendChild(h("button", { class: "ctl", text: t("c_apply"),
                onclick: function() {
                    bwApply(n)
                }
            }));
        });
    });
}
/* The bw command takes kbit/s and converts to 16-kbit register steps itself. */
function bwHex(mbit) {
    var kbit = Math.round(mbit * 1000);
    if (!(kbit >= 16 && kbit <= 10000000)) return null;
    var x = kbit.toString(16).padStart(4, "0");
    return x.length % 2 ? "0" + x : x;
}

function bwApply(n) {
    var cmds = [];
    if ($("bwi" + n).checked) {
        var ih = bwHex(parseFloat($("bwiv" + n).value));
        if (!ih) {
            toast(t("bw_in_err"), "err");
            return;
        }
        cmds.push("bw in " + n + " " + ih);
        cmds.push("bw in " + n + " " + $("bwm" + n).value);
    } else cmds.push("bw in " + n + " off");
    if ($("bwe" + n).checked) {
        var eh = bwHex(parseFloat($("bwev" + n).value));
        if (!eh) {
            toast(t("bw_out_err"), "err");
            return;
        }
        cmds.push("bw out " + n + " " + eh);
    } else cmds.push("bw out " + n + " off");
    postCmds(cmds).then(bwLoad).catch(function(){});
}
var SC_TYPES = ["bcast", "mcast", "ucast", "umcast"],
    scSig = "";

function scLoad() {
    return getJSON("/storm.json").then(function(s) {
        var tb = $("sctable").tBodies[0];
        byPort(s);
        var sig = s.map(function(p) {
            return p.port
        }).join();
        if (sig !== scSig) {
            scSig = sig;
            tb.innerHTML = "";
            s.forEach(function(p) {
                var n = p.port,
                    tr = tb.insertRow();
                tr.id = "scr" + n;
                tr.addEventListener("input", function() { tr.dataset.dirty = "1" });
                tr.addEventListener("change", function() { tr.dataset.dirty = "1" });
                tr.insertCell().textContent = n;
                SC_TYPES.forEach(function(ty) {
                    tr.insertCell().appendChild(h("span", { style: "display:flex;gap:4px" }, [
                        h("input", { class: "in sm", id: "scv" + ty + n, type: "number", min: "1", step: "1" }),
                        h("select", { class: "in", id: "scu" + ty + n }, [
                            h("option", { value: "pps", text: "pps" }),
                            h("option", { value: "kbps", text: "kbit/s" }),
                        ]),
                    ]));
                });
                tr.insertCell().appendChild(h("button", {
                    class: "ctl",
                    text: t("c_apply"),
                    onclick: function() {
                        scApply(n)
                    }
                }));
            });
        }
        s.forEach(function(p) {
            var n = p.port;
            if ($("scr" + n).dataset.dirty) return;
            SC_TYPES.forEach(function(v, k) {
                var on = p[v]["enabled"],
                    pps = p[v]["unit"] == "pps",
                    raw = parseInt(p[v]["rate"]);
                var inp = $("scv" + v + n),
                    sel = $("scu" + v + n);
                inp.value = on ? raw : "";
                sel.value = on && !pps ? "kbps" : "pps";
                inp.dataset.cur = on ? inp.value + " " + sel.value : "off";
            });
        });
    });
}

function scApply(n) {
    var cmds = [];
    for (var k = 0; k < SC_TYPES.length; k++) {
        var ty = SC_TYPES[k],
            inp = $("scv" + ty + n),
            u = $("scu" + ty + n).value,
            v = inp.value.trim(),
            want = "off";
        if (inp.validity.badInput) {
            toast(t("sc_err"), "err");
            return;
        }
        if (v !== "" && v !== "0") {
            var x = Number(v);
            if (!Number.isInteger(x) || x < 1 || (u === "pps" && x > 1048575) || (u === "kbps" && x > 10000000)) {
                toast(t("sc_err"), "err");
                return;
            }
            want = x + " " + u;
        }
        if (want !== inp.dataset.cur) cmds.push("storm " + n + " " + ty + " " + want);
    }
    delete $("scr" + n).dataset.dirty;
    if (!cmds.length) return;
    postCmds(cmds).then(scLoad).catch(function() {});
}
tabHooks.bw = {
    enter: function() {
        needPorts(function() {
            bwLoad().then(scLoad).catch(function() {})
        })
    }
};

var IPRE = /^(\d{1,3}\.){3}\d{1,3}$/;

function okIp(s) {
    if (!IPRE.test(s)) return false;
    return s.split(".").every(function(o) {
        return +o <= 255
    });
}

function sysLoad() {
    pollInfo().then(function() {
        $("sy-ip").value = S.info.ip_address || "";
        $("sy-mask").value = S.info.ip_netmask || "";
        $("sy-gw").value = S.info.ip_gateway || "";
        $("sy-host").value = S.info.hostname || "";
        $("sy-mode").value = S.info.ip_source === "dhcp" ? "dhcp" : "static";
        syModeUi();
        var sl = (S.info.syslog_server || "").split(":");
        if (sl[0] && sl[0] !== "0.0.0.0") $("sy-sysip").value = sl[0];
        if (sl[1]) $("sy-sysport").value = sl[1];
        if (S.info.session_timeout) $("sy-sesstmo").value = S.info.session_timeout;
    }).catch(function() {});
    cfgReload();
    dnsLoad();
}

function dnsLoad() {
    return api("/cmd", {
        method: "POST",
        body: "dns"
    }).then(function(r) {
        var m = r.body.match(/DNS servers ([\d.]+) ([\d.]+), from DHCP ([\d.]+)/);
        if (!m) return;

        function v(x) {
            return x === "0.0.0.0" ? "" : x
        }
        $("sy-dns1").value = v(m[1]);
        $("sy-dns2").value = v(m[2]);
        $("sy-dnsdhcp").textContent = m[3] === "0.0.0.0" ? "" : t("sy_dns_dhcp", {
            ip: m[3]
        });
    }).catch(function() {});
}

function cfgParseKnown(txt) {
    var igmp = false,
        syslog = false;
    txt.split(/\r?\n/).forEach(function(l) {
        l = l.trim();
        if (/^igmp on$/.test(l)) igmp = true;
        if (/^igmp off$/.test(l)) igmp = false;
        if (/^syslog on$/.test(l)) syslog = true;
        if (/^syslog off$/.test(l)) syslog = false;
    });
    $("sy-igmp").checked = igmp;
    $("sy-syslog").checked = syslog;
}
function syModeUi() {
    var dhcp = $("sy-mode").value === "dhcp";
    ["sy-ip", "sy-mask", "sy-gw", "sy-dns1", "sy-dns2"].forEach(function(id) {
        $(id).disabled = dhcp;
    });
}
$("sy-mode").addEventListener("change", syModeUi);
$("sy-apply").addEventListener("click", function() {
    var dhcp = $("sy-mode").value === "dhcp",
        ip = $("sy-ip").value.trim(),
        mask = $("sy-mask").value.trim(),
        gw = $("sy-gw").value.trim();
    if (!dhcp && (!okIp(ip) || !okIp(mask) || !okIp(gw))) {
        toast(t("sy_ip_err"), "err");
        return;
    }
    var d1 = $("sy-dns1").value.trim(),
        d2 = $("sy-dns2").value.trim();
    if (!dhcp && ((d1 && !okIp(d1)) || (d2 && !okIp(d2)))) {
        toast(t("sy_dns_err"), "err");
        return;
    }
    var cmds = [];
    var hn = $("sy-host").value.trim();
    if (hn && hn !== S.info.hostname) {
        if (!/^[\x21-\x7e]{1,23}$/.test(hn) || /["\\]/.test(hn)) {
            toast(t("sy_host_err"), "err");
            return;
        }
        cmds.push("hostname " + hn);
    }
    var toDhcp = dhcp && S.info.ip_source !== "dhcp";
    if (toDhcp) cmds.push("dns server 0.0.0.0\nip dhcp");
    else if (!dhcp) cmds.push("ip " + ip + "\nnetmask " + mask + "\ngw " + gw + "\ndns server " + (d1 || "0.0.0.0") + (d2 ? " " + d2 : ""));
    if (!cmds.length) return;
    var changingIp = !dhcp && ip !== S.info.ip_address;
    confirmModal(toDhcp ? t("sy_dhcp_q") : t("sy_net_q"), toDhcp ? t("sy_dhcp_d") : changingIp ? t("sy_net_d", {
        ip: ip
    }) : "", function() {
        postCmds(cmds).then(function() {
            if (changingIp) toast(t("sy_ip_changed", {
                ip: ip
            }), "ok");
            else sysLoad();
        }).catch(function() {});
    });
});
$("sy-igmp").addEventListener("change", function() {
    var el = this;
    postCmd("igmp " + (el.checked ? "on" : "off")).catch(function() {
        el.checked = !el.checked
    });
});
$("sy-syslog").addEventListener("change", function() {
    var cmds = [],
        el = this;
    if (el.checked) {
        var sip = $("sy-sysip").value.trim(),
            sp = $("sy-sysport").value.trim();
        if (sip && !okIp(sip)) {
            toast(t("sy_sysip_err"), "err");
            el.checked = false;
            return;
        }
        if (sp && !(+sp >= 1 && +sp <= 65535)) {
            toast(t("sy_sysport_err"), "err");
            el.checked = false;
            return;
        }
        if (sip) cmds.push("syslog ip " + sip);
        if (sp) cmds.push("syslog port " + sp);
        cmds.push("syslog on");
    } else cmds.push("syslog off");
    postCmds(cmds).catch(function() {});
});
$("sy-sesstmo").addEventListener("change", function() {
    var v = +this.value;
    if (!(v >= 1 && v <= 65535)) {
        toast(t("sy_sesstmo_err"), "err");
        sysLoad();
        return;
    }
    postCmd("session " + v).catch(function() {
        sysLoad()
    });
});
$("sy-pwapply").addEventListener("click", function() {
    var a = $("sy-pw1").value,
        b = $("sy-pw2").value,
        n = new Blob([a]).size;
    if (n < 1 || n > 20) {
        toast(t("sy_pw_len"), "err");
        return;
    }
    if (/\s/.test(a)) {
        toast(t("sy_pw_space"), "err");
        return;
    }
    if (a !== b) {
        toast(t("sy_pw_match"), "err");
        return;
    }
    confirmModal(t("sy_pw_q"), t("sy_pw_d"), function() {
        postCmd("passwd " + a).then(function() {
            $("sy-pw1").value = $("sy-pw2").value = "";
        }).catch(function() {});
    });
});
$("sy-send").addEventListener("click", sysConsole);
$("sy-cmd").addEventListener("keydown", function(e) {
    if (e.key === "Enter") sysConsole()
});

function sysConsole() {
    var c = $("sy-cmd").value.trim();
    if (!c) return;
    var out = $("sy-cout");
    api("/cmd", {
        method: "POST",
        body: c
    }).then(function(r) {
        var body = r.body.replace(/\s+$/, "");
        out.textContent += "> " + c + "\n";
        if (body) out.textContent += body + "\n";
        else out.textContent += (r.ok ? "OK" : "ERROR " + r.status) + "\n";
        if (out.textContent.length > 20000) out.textContent = out.textContent.slice(-16000);
        out.scrollTop = out.scrollHeight;
        if (r.ok && isConfCmd(c)) setDirty(true);
    }).catch(function(e) {
        out.textContent += "> " + c + "\n" + e + "\n"
    });
    $("sy-cmd").value = "";
}
$("logoutBtn").addEventListener("click", function() {
    api("/logout", {
        method: "POST",
        body: "1"
    }).then(function() {
        location.href = "/login.html";
    }, function() {
        location.href = "/login.html";
    });
});
$("sy-reboot").addEventListener("click", function() {
    confirmModal(t("sy_reboot_q"), S.dirty ? t("sy_reboot_d") : "", function() {
        api("/reset").catch(function() {});
        toast(t("sy_rebooting"), "ok");
    });
});

function cfgReload() {
    return getText("/config").then(function(x) {
        x = x.replace(/\0[\s\S]*$/, "");
        $("cfgedit").value = x;
        cfgBytes();
        cfgParseKnown(x);
    }).catch(function() {});
}

function cfgLongLine(v) {
    var ls = v.split("\n");
    for (var i = 0; i < ls.length; i++) {
        var n = new Blob([ls[i]]).size;
        if (n > 126) return {
            n: i + 1,
            m: n
        };
    }
    return null;
}

function cfgBytes() {
    var v = $("cfgedit").value,
        n = new Blob([v]).size;
    var el = $("cfgbytes");
    el.textContent = n + " / 4095 " + t("sy_bytes");
    el.style.color = (n > 4095 || cfgLongLine(v)) ? "var(--bad)" : "";
    return n;
}
$("cfgedit").addEventListener("input", cfgBytes);
$("cfgreload").addEventListener("click", cfgReload);
$("cfgwrite").addEventListener("click", function() {
    writeConfig($("cfgedit").value, t("cw_title"));
});
var ntpBase = null,
    ntpTimer = null;

function tzText(m) {
    var a = Math.abs(m);
    return (m < 0 ? "-" : "+") + String(Math.floor(a / 60)).padStart(2, "0") + ":" + String(a % 60).padStart(2, "0")
}

function ntpTick() {
    if (!ntpBase) return;
    var d = new Date(ntpBase.ms + (Date.now() - ntpBase.at));

    function p(n) {
        return String(n).padStart(2, "0")
    }
    $("sy-sync").textContent = t("sy_ago", {
        n: ntpBase.sync + Math.floor((Date.now() - ntpBase.at) / 60000)
    });
    $("sy-now").textContent = d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + " " +
        p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + " UTC" + ntpBase.tz;
}

function ntpLoad() {
    return api("/cmd", {
        method: "POST",
        body: "ntp"
    }).then(function(r) {
        var m = r.body.match(/NTP (on|off), server (\S*), address ([\d.]+), interval (\d+) min, timezone ([+-]\d\d:\d\d), dst (\w+)/);
        if (!m) return;
        var x = r.body.match(/Time (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d) UTC([+-]\d\d:\d\d)( DST)?, synchronised (\d+) min ago/);
        $("sy-ntpaddr").textContent = m[3] === "0.0.0.0" ? "-" : m[3];
        if (x) {
            ntpBase = {
                at: Date.now(),
                ms: Date.UTC(+x[1], +x[2] - 1, +x[3], +x[4], +x[5], +x[6]),
                tz: x[7] + (x[8] ? " DST" : ""),
                sync: +x[9]
            };
            ntpTick();
        } else {
            ntpBase = null;
            $("sy-now").textContent = t("sy_nosync");
            $("sy-sync").textContent = m[1] === "on" ? t("sy_waiting") : "-";
        }
        if ($("sy-ntpcard").dataset.dirty) return;
        $("sy-ntp").checked = m[1] === "on";
        $("sy-ntpsrv").value = m[2];
        $("sy-ntpint").value = m[4];
        $("sy-tz").value = m[5];
        $("sy-dst").value = m[6];
    }).catch(function() {});
}
[-720, -660, -600, -570, -540, -480, -420, -360, -300, -240, -210, -180, -120, -60, 0, 60, 120, 180, 210, 240, 270, 300, 330, 345,
    360, 390, 420, 480, 525, 540, 570, 600, 630, 660, 720, 765, 780, 840
].forEach(function(z) {
    $("sy-tz").appendChild(h("option", {
        value: tzText(z),
        text: "UTC" + tzText(z)
    }));
});
["change", "input"].forEach(function(ev) {
    $("sy-ntpcard").addEventListener(ev, function() {
        this.dataset.dirty = "1"
    })
});
$("sy-ntpapply").addEventListener("click", function() {
    var srv = $("sy-ntpsrv").value.trim(),
        iv = $("sy-ntpint").value.trim();
    if (!/^[A-Za-z0-9.-]{1,47}$/.test(srv)) {
        toast(t("sy_ntp_err"), "err");
        return;
    }
    if (!(+iv >= 1 && +iv <= 1440)) {
        toast(t("sy_ntpint_err"), "err");
        return;
    }
    delete $("sy-ntpcard").dataset.dirty;
    postCmds(["ntp server " + srv, "ntp interval " + iv, "ntp timezone " + $("sy-tz").value, "ntp dst " + $("sy-dst").value,
        "ntp " + ($("sy-ntp").checked ? "on" : "off")
    ]).then(ntpLoad).catch(function() {});
});
$("sy-ntprefresh").addEventListener("click", ntpLoad);
/* Front LEDs: `led` prints
 *   LEDs on|off / Night <hh:mm> <hh:mm>[, waiting for the time]|Night off /
 *   Now dark|lit */
function ledLoad() {
    return api("/cmd", {
        method: "POST",
        body: "led"
    }).then(function(r) {
        var txt = r.body || "";
        if (!r.ok || !/^LEDs (on|off)$/m.test(txt)) return;
        $("sy-led").checked = /^LEDs on$/m.test(txt);
        var m = txt.match(/^Night (\d\d:\d\d) (\d\d:\d\d)/m);
        $("sy-lednight").checked = !!m;
        if (m) {
            $("sy-ledfrom").value = m[1];
            $("sy-ledto").value = m[2];
        }
        $("sy-ledstate").textContent = /waiting for the time/.test(txt) ? t("sy_led_notime") :
            /^Now dark$/m.test(txt) ? t("sy_led_dark") : t("sy_led_lit");
    }).catch(function() {});
}

$("sy-ledapply").addEventListener("click", function() {
    var cmds = ["led " + ($("sy-led").checked ? "on" : "off")];
    if ($("sy-lednight").checked) {
        var a = $("sy-ledfrom").value,
            b = $("sy-ledto").value;
        if (!/^\d\d:\d\d$/.test(a) || !/^\d\d:\d\d$/.test(b) || a === b) {
            toast(t("sy_led_err"), "err");
            return;
        }
        cmds.push("led night " + a + " " + b);
    } else cmds.push("led night off");
    postCmds(cmds).then(ledLoad).catch(function() {});
});

tabHooks.system = {
    enter: function() {
        sysLoad();
        ntpLoad();
        ledLoad();
        clearInterval(ntpTimer);
        ntpTimer = setInterval(ntpTick, 1000)
    },
    leave: function() {
        clearInterval(ntpTimer)
    },
};

var CONF_OVERWRITE = [
    /^ip\b/, /^gw\b/, /^netmask\b/, /^hostname\b/,
    /^syslog\s+ip\b/, /^syslog\s+port\b/, /^dns\s+server\b/, /^passwd\b/, /^session\b/,
    /^ntp\s+server\b/, /^ntp\s+interval\b/, /^ntp\s+timezone\b/, /^ntp\s+dst\b/,
    /^vlan\s+\d{1,4}\s+mgmt$/, /^vlan\s+\d{1,4}(?!\s+mgmt\b)/,
    /^pvid\s+\d{1,2}\b/,
    /^port\s+\d{1,2}(?!\s+(name|lldp|cable)\b)/, /^port\s+\d{1,2}\s+name\b/, /^port\s+\d{1,2}\s+cable\b/,
    /^mirror\b/,
    /^lag\s+\d\b/, /^laghash\s+\d\b/, /^isolate\s+\d{1,2}\b/,
    /^stp\s+(prio|hello|maxage|fwd|txhold|version|pathcost|bpdu)\b/,
    /^stp\s+(port\s+\d{1,2}|lag\s+[1-4])\s+(edge|cost|prio|guard|filter|p2p)\b/,
    /^igmp\b/, /^mtu\s+\d{1,2}\b/, /^storm\s+\d{1,2}\s+(bcast|mcast|ucast|umcast)\b/,
];
var CONF_TOGGLE = [/^(led)\s+(on|off)$/, /^(syslog)\s+(on|off)$/, /^(ntp)\s+(on|off)$/, /^(rldp)\s+(on|off)$/, /^(rldp\s+\d{1,2})\s+(on|off)$/, /^(stp)\s+(on|off)$/, /^(lldp)\s+(on|off)$/, /^(stp\s+(port\s+\d{1,2}|lag\s+[1-4]))\s+(on|off)$/];

function mergeConf(base, texts) {
    var conf = base.slice();

    function drop(rx) {
        conf = conf.filter(function(c) {
            return !rx.test(c)
        })
    }
    texts.forEach(function(txt) {
        txt.split(/\r?\n/).forEach(function(line) {
            line = line.trim().replace(/\s+/g, " ");
            if (!line) return;
            var m;
            if ((m = line.match(/^vlan (?!1 )(\d{1,4}) d$/))) {
                drop(new RegExp("^vlan " + m[1] + "( |$)"));
                return;
            }
            if ((m = line.match(/^lag (\d) d$/))) {
                drop(new RegExp("^lag(hash)? " + m[1] + "( |$)"));
                return;
            }
            if ((m = line.match(/^eee (on|off)(?: (\d{1,2}))?(?: (?:100m|1g|2g5))?$/))) {
                if (m[2]) drop(new RegExp("^eee (on|off) " + m[2] + "\\b"));
                else drop(/^eee /);
                conf.push(line);
                return;
            }
            if ((m = line.match(/^lag (\d) lacp off$/))) {
                drop(new RegExp("^lag " + m[1] + " lacp( |$)"));
                return;
            }
            if (line === "mirror off") {
                drop(/^mirror /);
                return;
            }
            if ((m = line.match(/^(port \d{1,2} lldp) (permit|block)$/))) {
                drop(new RegExp("^" + m[1] + " (permit|block)$"));
                conf.push(line);
                return;
            }
            if ((m = line.match(/^poe port (\d{1,2}) (on|off)$/))) {
                drop(new RegExp("^poe port " + m[1] + " (on|off)$"));
                conf.push(line);
                return;
            }
            if (/^led night /.test(line) && isConfCmd(line)) {
                drop(/^led night /);
                if (line !== "led night off") conf.push(line);
                return;
            }
            if (/^poe global (on|off)$/.test(line)) {
                drop(/^poe (port \d{1,2}|global) (on|off)$/);
                conf.push(line);
                return;
            }
            if (line === "ip dhcp") drop(/^(netmask|gw|dns server) /);
            if (!isConfCmd(line)) return;
            if ((m = line.match(/^port (\d{1,2}) name$/))) {
                drop(new RegExp("^port " + m[1] + " name( |$)"));
                return;
            }
            if ((m = line.match(/^port (\d{1,2}) cable none$/))) {
                drop(new RegExp("^port " + m[1] + " cable "));
                return;
            }
            if ((m = line.match(/^ingress (.+)$/))) {
                if (/^[tua]$/.test(m[1])) {
                    drop(/^ingress /);
                    conf.push(line);
                    return;
                }
                var ports = {},
                    order = [],
                    last = -1;
                conf.forEach(function(c, i) {
                    if (/^ingress [tua]$/.test(c)) last = i;
                });
                conf.forEach(function(c, i) {
                    var cm = c.match(/^ingress (.+)$/);
                    if (!cm || /^[tua]$/.test(cm[1]) || i < last) return;
                    cm[1].split(" ").forEach(function(tk) {
                        var n = tk.slice(0, -1);
                        if (!(n in ports)) order.push(n);
                        ports[n] = tk;
                    });
                });
                m[1].split(" ").forEach(function(tk) {
                    var n = tk.slice(0, -1);
                    if (!(n in ports)) order.push(n);
                    ports[n] = tk;
                });
                conf = conf.filter(function(c) {
                    var cm = c.match(/^ingress (.+)$/);
                    return !cm || /^[tua]$/.test(cm[1])
                });
                order.sort(function(a, b) {
                    return a - b
                });
                conf.push("ingress " + order.map(function(n) {
                    return ports[n]
                }).join(" "));
                return;
            }
            if ((m = line.match(/^bw (in|out) (\d{1,2}) (\S+)$/))) {
                var pre = "^bw " + m[1] + " " + m[2] + " ";
                if (m[1] === "out" || m[3] === "off") drop(new RegExp(pre));
                else if (m[3] === "drop" || m[3] === "fc") drop(new RegExp(pre + "(drop|fc)$"));
                else drop(new RegExp(pre + "(off|[0-9a-f]+)$"));
                conf.push(line);
                return;
            }
            for (var i = 0; i < CONF_TOGGLE.length; i++) {
                if ((m = line.match(CONF_TOGGLE[i]))) {
                    drop(new RegExp("^" + m[1] + " (on|off)$"));
                    break;
                }
            }
            for (var j = 0; j < CONF_OVERWRITE.length; j++) {
                var rx = CONF_OVERWRITE[j];
                if (rx.test(line)) {
                    var key = line.match(rx)[0];
                    conf = conf.filter(function(item) {
                        return !(item === key || (item.indexOf(key + " ") === 0 &&
                            !/\smgmt$/.test(item) && item.indexOf(key + " name ") !== 0 && item.indexOf(key + " lldp ") !== 0 &&
                            item.indexOf(key + " cable ") !== 0));
                    });
                    break;
                }
            }
            if (/^vlan \d{1,4} mgmt$/.test(line)) drop(/^vlan \d{1,4} mgmt$/);
            conf.push(line);
        });
    });
    return conf;
}

function writeConfig(txt, title, fromLog) {
    var info = h("p", {
            class: "small mut"
        }),
        warn = h("p", {
            class: "small"
        });
    var ed = h("textarea", {
        class: "cfg",
        spellcheck: "false",
        placeholder: t("cw_empty"),
        style: "min-height:45vh"
    });
    ed.value = txt.replace(/\r\n/g, "\n");
    var ok = h("button", {
        class: "ctl pri",
        text: t("sy_write"),
        onclick: function() {
            closeModal();
            doWriteConfig(cfgText(ed.value), fromLog)
        }
    });

    function refresh() {
        var v = cfgText(ed.value),
            bytes = new Blob([v]).size,
            long = cfgLongLine(v);
        var unknown = v.split("\n").filter(function(l) {
            return l.trim() && !isConfCmd(l.trim().replace(/\s+/g, " "))
        });
        info.textContent = t("cw_info", {
            n: bytes
        });
        ok.disabled = bytes > 4095 || !!long;
        warn.style.color = ok.disabled ? "var(--bad)" : "var(--warn)";
        warn.textContent = bytes > 4095 ? t("cw_toolarge") : long ? t("cw_longline", long) : (unknown.length ? t("cw_unknown") + unknown.join(" | ") : "");
    }
    ed.addEventListener("input", refresh);
    refresh();
    modal(title, h("div", null, [info, warn, ed]), [h("button", {
        class: "ctl",
        text: t("c_cancel"),
        onclick: closeModal
    }), ok]);
}

function cfgText(txt) {
    txt = txt.replace(/\r\n/g, "\n");
    return txt && txt.slice(-1) !== "\n" ? txt + "\n" : txt;
}

function doWriteConfig(txt, fromLog) {
    var form = new FormData();
    form.append("configuration", new Blob([txt], {
        type: "application/octet-stream"
    }), "config.txt");
    toast(t("cw_writing"));
    api("/config", {
        method: "POST",
        body: form
    }).then(function(r) {
        if (!r.ok) throw new Error(t("cw_failed", {
            n: r.status
        }));
        return getText("/config");
    }).then(function(back) {
        back = back.replace(/\0[\s\S]*$/, "").replace(/\r\n/g, "\n").trim();
        if (back !== txt.trim()) throw new Error(t("cw_verify_fail"));
        if (!fromLog) return false;
        return api("/cmd_log_clear").then(function() {
            return true
        }, function() {
            return true
        });
    }).then(function(cleared) {
        if (cleared) setDirty(false);
        $("cfgedit").value = txt;
        cfgBytes();
        cfgParseKnown(txt);
        toast(t("cw_saved"), "ok");
    }).catch(function(e) {
        toast(e.message || String(e), "err")
    });
}
$("saveBtn").addEventListener("click", function() {
    toast(t("cw_collect"));
    Promise.all([
        getText("/config"),
        getText("/cmd_log"),
    ]).then(function(r) {
        var cur = r[0].replace(/\0[\s\S]*$/, "").split(/\r?\n/).map(function(l) {
            return l.trim().replace(/\s+/g, " ")
        }).filter(Boolean);
        var merged = mergeConf(cur, [r[1].replace(/\0[\s\S]*$/, "")]);
        writeConfig(merged.join("\n"), t("cw_save_title"), true);
    }).catch(function(e) {
        toast(e.message || String(e), "err")
    });
});

var fwBuf = null,
    fwOther = false;
// Every image carries its machine name as a NUL-terminated string, the same
// one the running switch reports as hw_ver: an image without it was built
// for another board (SFP, LED and button pins differ between machines).
function fwForThisSwitch(u) {
    var name = S.info.hw_ver;
    if (!name) return true;
    var n = [];
    for (var i = 0; i < name.length; i++) n.push(name.charCodeAt(i) & 0xff);
    n.push(0);
    outer: for (var p = 0; p <= u.length - n.length; p++) {
        for (var k = 0; k < n.length; k++)
            if (u[p + k] !== n[k]) continue outer;
        return true;
    }
    return false;
}
$("fwfile").addEventListener("change", function() {
    var f = this.files[0];
    fwBuf = null;
    fwOther = false;
    $("fwup").disabled = true;
    $("fwinfo").textContent = "";
    if (!f) return;
    var info = $("fwinfo");
    info.textContent = t("fw_checking", {
        f: f.name,
        n: f.size
    });
    f.arrayBuffer().then(function(buf) {
        var u = new Uint8Array(buf),
            msg = null;
        if (u.length !== 524288) msg = t("fw_size_err", {
            n: u.length
        });
        else if (u[0] !== 0x00 || u[1] !== 0x40 || u[2] !== 0x02) msg = t("fw_magic_err");
        else {
            var crc = 0;
            for (var i = 0; i < u.length; i++) {
                crc ^= u[i];
                for (var b = 0; b < 8; b++) crc = (crc & 1) ? ((crc >>> 1) ^ 0xA001) : (crc >>> 1);
            }
            if (crc !== 0xB001) msg = t("fw_crc_err");
        }
        if (msg) {
            info.innerHTML = '<span style="color:var(--bad)">\u2715 ' + esc(msg) + "</span>";
            return;
        }
        fwBuf = f;
        fwOther = !fwForThisSwitch(u);
        info.innerHTML = '<span style="color:var(--ok)">\u2713 ' + esc(t("fw_valid")) + "</span>" +
            (fwOther ? '<br><span style="color:var(--warn)">\u26a0 ' + esc(t("fw_other", {
                m: S.info.hw_ver
            })) + "</span>" : "");
        $("fwup").disabled = false;
    });
});
$("fwup").addEventListener("click", function() {
    if (!fwBuf) return;
    confirmModal(t("fw_q"), (fwOther ? t("fw_other", {
        m: S.info.hw_ver
    }) + " " : "") + t("fw_d"), function() {
        var form = new FormData();
        form.append("uploadedfile", fwBuf, fwBuf.name);
        var xhr = new XMLHttpRequest();
        var prog = $("fwprog"),
            st = $("fwstat");
        var sent = false,
            settled = false,
            t0 = Date.now(),
            pct = 0;
        prog.style.display = "";
        prog.value = 0;
        $("fwup").disabled = true;

        function settle(fn) {
            if (settled) return;
            settled = true;
            clearInterval(tick);
            prog.style.display = "none";
            fn();
        }
        var tick = setInterval(function() {
            var s = Math.round((Date.now() - t0) / 1000);
            st.textContent = sent ? t("fw_finishing", {
                s: s
            }) : t("fw_uploading", {
                p: pct,
                s: s
            });
        }, 500);
        st.textContent = t("fw_uploading", {
            p: 0,
            s: 0
        });
        xhr.upload.onprogress = function(e) {
            if (e.lengthComputable) {
                pct = Math.round(100 * e.loaded / e.total);
                prog.value = pct;
            }
        };
        xhr.upload.onload = function() {
            sent = true;
            prog.removeAttribute("value");
        };
        xhr.onload = function() {
            settle(function() {
                if (xhr.status === 200) {
                    st.textContent = t("fw_verified");
                    fwSettle(st, true);
                } else {
                    var why = (xhr.responseText || "").trim().split("\n")[0];
                    st.textContent = "\u2715 " + t("fw_rejected") + " (HTTP " + xhr.status + (why ? ": " + why : "") + ")";
                    $("fwup").disabled = false;
                }
            })
        };
        xhr.onerror = function() {
            settle(function() {
                if (!sent) {
                    st.textContent = t("fw_lost");
                    $("fwup").disabled = false;
                    return;
                }
                fwSettle(st, false);
            })
        };
        xhr.open("POST", "/upload");
        xhr.send(form);
    });
});
/* knownGood: the firmware answered 200, so an early reply only means the
 * reset is still pending. Without a verdict an early reply means no reboot
 * happened, i.e. the image was rejected. Raw fetch: a 401 from the fresh
 * boot still counts as "the switch is back". */
function fwSettle(st, knownGood) {
    var waited = 3,
        down = false;

    function probe() {
        var ctl = ("AbortController" in window) ? new AbortController() : null;
        var to = setTimeout(function() {
            if (ctl) ctl.abort()
        }, 2500);
        fetch("/information.json", {
            signal: ctl ? ctl.signal : undefined,
            cache: "no-store"
        }).then(function() {
            clearTimeout(to);
            if (!down && waited <= 9) {
                if (!knownGood) {
                    st.textContent = "\u2715 " + t("fw_noreboot");
                    $("fwup").disabled = false;
                    return;
                }
                waited += 3;
                setTimeout(probe, 3000);
                return;
            }
            st.textContent = t("fw_applied") + " \u2713";
            modal(t("fw_done_t"), h("p", {
                    text: t("fw_done")
                }),
                [h("button", {
                    class: "ctl pri",
                    text: t("fw_login"),
                    onclick: function() {
                        location.href = "/login.html"
                    }
                })]);
        }, function() {
            clearTimeout(to);
            down = true;
            waited += 3;
            st.textContent = t("fw_rebooting");
            if (waited > 150) {
                st.textContent = t("fw_timeout");
                $("fwup").disabled = false;
                return;
            }
            setTimeout(probe, 3000);
        });
    }
    setTimeout(probe, 3000);
}
function fwCheck() {
    if(!S.info.flash_size.trim().match(/^\d+\s*MB$/i)) {
        $("fwinfo").innerHTML = '<span style="color:var(--bad)">\u2715 ' + t("fw_toosmall") + "</span>";
        $("fwfile").disabled = true;
    }
}
tabHooks.fw = {
    enter: function() {
        pollInfo().then(fwCheck).catch(function() {});
    },
};

window.addEventListener("hashchange", function() {
    var id = location.hash.slice(1);
    if (TABS.some(function(tb) {
            return tb.id === id
        }) && id !== curTab) showTab(id);
});
(function() {
    var id = location.hash.slice(1);
    if (!TABS.some(function(tb) {
            return tb.id === id
        })) id = "dash";
    pollInfo().catch(function() {});
    getText("/cmd_log").then(function(x) {
        x = x.replace(/\0[\s\S]*$/, "").trim();
        if (x && x.split(/\r?\n/).some(function(l) {
                return isConfCmd(l.trim())
            })) setDirty(true);
    }).catch(function() {});
    showTab(id);
})();
