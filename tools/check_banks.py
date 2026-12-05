#!/usr/bin/env python3
# Usage: tools/check_banks.py output/<MACHINE>   (after a build; exit 1 on a finding)
"""Flag direct references that cross code banks in an SDCC banked build.

For every module .asm under BUILDDIR: the bank its code sits in (from .area
BANKn; HOME/CSEG/CONST otherwise), and every reference to a code symbol of
another module. A reference is fine when the target is in the common area
(address < 0x4000), in the caller's own bank, or is the r0/r1/r2 load of a
__sdcc_banked_call. Anything else would run or read the wrong bank.
"""
import re, sys, pathlib
B = pathlib.Path(sys.argv[1])
addr = {}
for line in (B / 'rtlplayground.map').read_text(errors='replace').splitlines():
    m = re.match(r'^C:\s+([0-9A-F]+)\s+(_\w+)\s', line)
    if m:
        addr[m.group(2)] = int(m.group(1), 16)
def bank_of(a):
    return 0 if a < 0x4000 else a >> 16
bad = 0
for asm in sorted(B.rglob('*.asm')):
    text = asm.read_text(errors='replace')
    own = set(re.findall(r'^(_\w+)::?', text, re.M))
    banks = sorted(set(re.findall(r'^\s*\.area\s+(BANK\d)', text, re.M)))
    if len(banks) > 1:
        print(f'{asm.relative_to(B)}: code and constants split over {", ".join(banks)}')
        bad += 1
    area = None
    for line in text.splitlines():
        m = re.match(r'\s*\.area\s+(\w+)', line)
        if m:
            area = m.group(1)
            continue
        if not area or not (area.startswith('BANK') or area in ('CSEG', 'HOME', 'CONST', 'GSINIT', 'GSFINAL')):
            continue
        if line.lstrip().startswith(';'):
            continue
        caller = int(area[4:]) if area.startswith('BANK') else 0
        for sym in set(re.findall(r'(?<![\w$])(_\w+)', line)):
            if sym in own or sym not in addr:
                continue
            tb = bank_of(addr[sym])
            if tb == 0 or tb == caller:
                continue
            if re.search(r'\br0,\s*#%s\s*$|\br1,\s*#\(%s >> 8\)|\br2,\s*#\(%s >> 16\)' % (sym, sym, sym), line):
                continue
            if re.match(r'\s*\.globl\s', line):
                continue
            print(f'{asm.relative_to(B)} [{area}] -> {sym} in BANK{tb}: {line.strip()}')
            bad += 1
print(f'{bad} cross-bank direct references')
sys.exit(1 if bad else 0)
