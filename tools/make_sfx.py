#!/usr/bin/env python3
"""Tạo toàn bộ mp3 hiệu ứng + nhạc boss cho Thiên Tông Honor (chỉ cần numpy, scipy, ffmpeg).

  python3 tools/make_sfx.py

Ra:  public/assets/sfx/{bolt,slash,burst,quake,dash}_{0,1,2}.mp3   (0 = Bóng Đêm, 1 = Huyết Hoa, 2 = Kim Tiền)
     public/assets/sfx/die_{g,s,b,t}.mp3                           (ghoul, stalker, Vua Hồn Ma, Tiêu Dao Tử)
     public/assets/music_tdt.mp3                                   (nhạc săn mồi của Tiêu Dao Tử, lặp 60s)
"""
import os, subprocess, tempfile, sys
import numpy as np
from scipy import signal, fft as sf
from scipy.io import wavfile
from scipy.signal import fftconvolve

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, '..', 'public', 'assets')
SFX_DIR = os.path.join(ASSETS, 'sfx')
os.makedirs(SFX_DIR, exist_ok=True)

sr = 44100
TAU = 2 * np.pi
rng = np.random.default_rng(2024)


# ============================================================ helpers
def tt(d):
    return np.arange(int(d * sr)) / sr

def svf(x, fc, q=0.8, mode='bp'):
    """State-variable filter (TPT) với tần số cắt thay đổi theo thời gian."""
    n = len(x)
    fc = np.broadcast_to(np.asarray(fc, float), (n,))
    g = np.tan(np.pi * np.clip(fc, 20, sr * 0.45) / sr)
    k = 1.0 / q
    a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2
    a1, a2, a3, xs = a1.tolist(), a2.tolist(), a3.tolist(), x.tolist()
    ic1 = ic2 = 0.0
    y = [0.0] * n
    for i in range(n):
        v3 = xs[i] - ic2
        v1 = a1[i] * ic1 + a2[i] * v3
        v2 = ic2 + a2[i] * ic1 + a3[i] * v3
        ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2
        if mode == 'bp': y[i] = k * v1
        elif mode == 'lp': y[i] = v2
        else: y[i] = xs[i] - k * v1 - v2
    return np.array(y)

def lp(x, fc, o=2):
    return signal.sosfilt(signal.butter(o, fc, 'low', fs=sr, output='sos'), x)

def hp(x, fc, o=2):
    return signal.sosfilt(signal.butter(o, fc, 'high', fs=sr, output='sos'), x)

def noise(n):
    return rng.standard_normal(n)

def nrm(x):
    s = np.std(x)
    return x / s if s > 0 else x

def phase(f0, f1, d, curve=1.0, vib=0.0, vibf=5.0):
    n = int(d * sr); u = np.arange(n) / n
    f = f0 * (f1 / f0) ** (u ** curve)
    if vib: f = f * (1 + vib * np.sin(TAU * vibf * u * d))
    return np.cumsum(f) / sr * TAU

def sine(f0, f1, d, curve=1.0, vib=0.0, vibf=5.0):
    return np.sin(phase(f0, f1, d, curve, vib, vibf))

def saw(f0, f1, d, curve=1.0, vib=0.0, vibf=5.0):
    return signal.sawtooth(phase(f0, f1, d, curve, vib, vibf))

def boom(d, f0, f1, tau, drive=2.0):
    t = tt(d)
    return np.tanh(drive * sine(f0, f1, d, 0.6)) * np.exp(-t / tau) * np.minimum(1, t / 0.003)

def dec(d, tau, a=0.003):
    t = tt(d)
    return np.minimum(1, t / a) * np.exp(-t / tau)

def whoosh(d, f0, f1, q=1.0, a=0.3, arc=True):
    n = int(d * sr); u = np.arange(n) / n
    fc = f0 * (f1 / f0) ** (np.sin(np.pi * u) if arc else u)
    y = nrm(svf(noise(n), fc, q, 'bp'))
    e = np.where(u < a, np.sin(0.5 * np.pi * u / a) ** 2, np.cos(0.5 * np.pi * (u - a) / (1 - a)) ** 2)
    return y * e

def crackle(d, dens, fc=3000, tau=0.012):
    n = int(d * sr)
    imp = (rng.random(n) < dens / sr) * rng.uniform(0.3, 1, n) * rng.choice([-1, 1], n)
    k = np.exp(-np.arange(int(0.05 * sr)) / (tau * sr))
    return hp(fftconvolve(imp, k)[:n], fc * 0.4) * 4

def bell(f, d, ratios=(1, 2.76, 5.40, 8.93), amps=(1, .6, .35, .2), decs=(.18, .10, .05, .03)):
    t = tt(d); s = np.zeros_like(t)
    for r, a, dc in zip(ratios, amps, decs):
        s += a * np.sin(TAU * f * r * t + rng.uniform(0, TAU)) * np.exp(-t / dc)
    return s * np.minimum(1, t / 0.001)

def place(buf, sig, t0, amp=1.0):
    i = int(t0 * sr); m = min(len(sig), len(buf) - i)
    if m > 0 and i >= 0: buf[i:i + m] += amp * sig[:m]

def coins(buf, times, fr=(1900, 4200), amp=0.25, d=0.4):
    for tm in times:
        place(buf, bell(rng.uniform(*fr), d), tm, amp * rng.uniform(0.6, 1.0))

_IR = {}
def ir(rt, damp, seed):
    key = (rt, damp, seed)
    if key not in _IR:
        r = np.random.default_rng(seed); n = int(rt * sr); t = np.arange(n) / sr
        x = r.standard_normal(n) * np.exp(-6.9078 * t / rt)
        x = signal.sosfilt(signal.butter(1, damp, 'low', fs=sr, output='sos'), x)
        m = int(0.012 * sr); x[:m] *= np.linspace(0, 1, m)
        _IR[key] = x / np.sqrt(np.sum(x ** 2))
    return _IR[key]

def finish(dry, wet=0.5, rt=1.5, damp=4500, peak=0.85, fade=0.05):
    """dry mono -> stereo có hồi âm, cắt đuôi, chuẩn hoá đỉnh."""
    tail = int(rt * sr * 0.7)
    d = np.concatenate([dry, np.zeros(tail)])
    wl = fftconvolve(d, ir(rt, damp, 1))[:len(d)]
    wr = fftconvolve(d, ir(rt, damp, 2))[:len(d)]
    L = d + wet * 1.6 * wl; R = d + wet * 1.6 * wr
    st = np.stack([L, R], 1)
    env = np.max(np.abs(st), 1)
    idx = np.where(env > env.max() * 0.01)[0]
    st = st[:idx[-1] + 1]
    st *= peak / np.max(np.abs(st))
    nf = int(fade * sr); st[-nf:] *= np.linspace(1, 0, nf)[:, None]
    ni = int(0.001 * sr); st[:ni] *= np.linspace(0, 1, ni)[:, None]
    return st

def save_mp3(st, path, kbps=128):
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as f:
        tmp = f.name
    wavfile.write(tmp, sr, (np.clip(st, -1, 1) * 32767).astype(np.int16))
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', tmp, '-codec:a', 'libmp3lame',
                    '-b:a', f'{kbps}k', path], check=True)
    os.unlink(tmp)
    return st


# ============================================================ Bóng Đêm (0): tối, hụt hơi, sub nặng
def bolt_0():
    b = np.zeros(int(0.7 * sr))
    place(b, whoosh(0.5, 3000, 300, 1.2, 0.08, arc=False), 0, 0.9)
    place(b, sine(700, 160, 0.5, 0.7) * dec(0.5, 0.18), 0, 0.30)
    place(b, sine(721, 165, 0.5, 0.7) * dec(0.5, 0.18), 0, 0.20)
    place(b, boom(0.3, 120, 45, 0.1), 0, 0.55)
    return finish(b, 0.55, 1.6)

def slash_0():
    b = np.zeros(int(0.6 * sr))
    place(b, whoosh(0.38, 500, 2600, 0.9, 0.45), 0, 1.0)
    place(b, sine(220, 110, 0.35) * np.sin(np.pi * np.arange(int(0.35 * sr)) / (0.35 * sr)), 0, 0.22)
    place(b, lp(noise(int(0.3 * sr)), 700) * dec(0.3, 0.07) * 3, 0.1, 0.3)
    return finish(b, 0.5, 1.5)

def burst_0():
    b = np.zeros(int(1.4 * sr))
    n = int(0.35 * sr); u = np.arange(n) / n
    place(b, nrm(svf(noise(n), 200 * 12 ** u, 1.0, 'lp')) * u ** 2, 0, 0.6)          # hút vào
    place(b, boom(1.0, 110, 35, 0.32, 2.5), 0.35, 1.0)
    place(b, nrm(lp(noise(int(1.0 * sr)), 900)) * dec(1.0, 0.3), 0.35, 0.5)
    place(b, sine(440, 110, 0.9, 0.5, 0.01, 6) * dec(0.9, 0.3), 0.35, 0.25)
    return finish(b, 0.85, 2.6, 3500)

def quake_0():
    b = np.zeros(int(1.6 * sr))
    t = tt(1.5)
    rum = nrm(lp(noise(len(t)), 110, 3)) * dec(1.5, 0.6, 0.02) * (1 + 0.5 * np.sin(TAU * 17 * t))
    place(b, rum, 0, 0.7)
    place(b, boom(1.4, 70, 30, 0.5, 2.5), 0, 1.0)
    place(b, hp(noise(int(0.15 * sr)), 800) * dec(0.15, 0.05, 0.001), 0.01, 0.6)       # nứt đá
    for _ in range(14):
        place(b, lp(noise(int(0.06 * sr)), 1800) * dec(0.06, 0.02, 0.001), rng.uniform(0.1, 1.0), rng.uniform(.1, .3))
    return finish(b, 0.5, 1.8, 3000)

def dash_0():
    b = np.zeros(int(0.45 * sr))
    place(b, whoosh(0.3, 300, 4000, 1.0, 0.7, arc=False), 0, 1.0)
    place(b, sine(200, 800, 0.2, 1.2) * dec(0.2, 0.08, 0.01), 0, 0.2)
    return finish(b, 0.45, 1.2)


# ============================================================ Huyết Hoa (1): sắc, ướt, chói
def bolt_1():
    b = np.zeros(int(0.6 * sr))
    for dt in (1.0, 1.012):
        place(b, lp(saw(1400 * dt, 500 * dt, 0.45, 0.8), 5000) * dec(0.45, 0.2, 0.004), 0, 0.28)
    place(b, crackle(0.45, 900) * dec(0.45, 0.25), 0, 0.35)
    place(b, boom(0.25, 140, 60, 0.08), 0, 0.5)
    return finish(b, 0.35, 1.0, 6000)

def slash_1():
    b = np.zeros(int(0.7 * sr))
    place(b, hp(noise(int(0.3 * sr)), 4000) * dec(0.3, 0.08, 0.004), 0, 0.9)
    place(b, whoosh(0.16, 2000, 9000, 1.0, 0.3, arc=False), 0, 0.8)
    place(b, bell(1800, 0.5, (1, 2.32, 4.17, 6.5), (1, .6, .4, .25), (.35, .2, .12, .08)), 0.01, 0.30)
    place(b, lp(noise(int(0.2 * sr)), 400) * dec(0.2, 0.06) * 3, 0.02, 0.45)
    return finish(b, 0.35, 1.1, 6500)

def burst_1():
    b = np.zeros(int(1.3 * sr))
    place(b, boom(0.9, 90, 40, 0.22, 2.2), 0, 0.9)
    place(b, nrm(lp(noise(int(0.8 * sr)), 1200)) * dec(0.8, 0.25), 0, 0.6)
    place(b, whoosh(0.5, 500, 3500, 0.9, 0.25, arc=False), 0, 0.5)
    for _ in range(26):                                                                    # cánh hoa lấp lánh
        tm = 0.05 + 0.6 * rng.random() ** 1.4
        place(b, np.sin(TAU * rng.uniform(1500, 5000) * tt(0.15)) * dec(0.15, 0.05, 0.003), tm, 0.12)
    return finish(b, 0.65, 2.0, 5000)

def quake_1():
    b = np.zeros(int(1.7 * sr))
    place(b, boom(1.2, 80, 35, 0.4, 2.5), 0, 1.0)
    n = int(0.7 * sr); u = np.arange(n) / n
    gur = nrm(svf(noise(n), 200 + 700 * u, 2.5, 'bp')) * (0.6 + 0.4 * np.sin(TAU * 14 * u * 0.7)) * np.sin(np.pi * u) ** 0.7
    place(b, gur, 0.05, 0.6)
    place(b, hp(noise(int(0.2 * sr)), 800) * dec(0.2, 0.06, 0.001), 0.02, 0.7)
    place(b, lp(saw(200, 600, 0.8, 1.5), 1600) * np.sin(np.pi * np.arange(int(0.8 * sr)) / (0.8 * sr)), 0.1, 0.22)
    return finish(b, 0.6, 2.0, 3500)

def dash_1():
    b = np.zeros(int(0.45 * sr))
    place(b, whoosh(0.26, 800, 6000, 1.1, 0.6, arc=False), 0, 1.0)
    t = tt(0.2)
    place(b, sine(1600, 400, 0.2, 0.8) * (1 + 0.5 * np.sin(TAU * 40 * t)) * dec(0.2, 0.08, 0.005), 0, 0.25)
    return finish(b, 0.5, 1.3, 6000)


# ============================================================ Kim Tiền (2): đồng, chuông, lửa
def bolt_2():
    b = np.zeros(int(0.8 * sr))
    n = int(0.5 * sr); u = np.arange(n) / n
    fire = nrm(svf(noise(n), 2500 * 0.2 ** u, 0.7, 'bp'))
    place(b, fire * dec(0.5, 0.22, 0.01), 0, 0.8)
    place(b, crackle(0.5, 300, 3000) * dec(0.5, 0.3), 0, 0.4)
    coins(b, [0.03, 0.09, 0.15], (2200, 3300), 0.35)
    place(b, boom(0.25, 110, 50, 0.09), 0, 0.5)
    return finish(b, 0.4, 1.2, 6000)

def slash_2():
    b = np.zeros(int(0.8 * sr))
    place(b, whoosh(0.32, 1000, 6000, 0.9, 0.4), 0, 0.9)
    coins(b, np.sort(rng.uniform(0.05, 0.4, 5)), (2200, 4000), 0.3)
    place(b, bell(700, 0.6, (1, 2.0, 3.01, 4.2), (1, .5, .3, .2), (.5, .3, .2, .1)), 0.02, 0.22)
    return finish(b, 0.4, 1.3, 6000)

def burst_2():
    b = np.zeros(int(1.5 * sr))
    n = int(0.9 * sr); u = np.arange(n) / n
    sw = nrm(svf(noise(n), 400 * 6.25 ** np.sin(0.5 * np.pi * u), 1.0, 'bp')) * np.sin(np.pi * u) ** 0.8 * (0.7 + 0.3 * np.sin(TAU * 9 * u))
    place(b, sw, 0, 0.7)
    place(b, boom(0.6, 100, 40, 0.2), 0, 0.8)
    for _ in range(40):                                                                    # lốc xoáy tiền
        tm = 0.05 + 1.05 * np.sin(np.pi * rng.random()) ** 0.8 * rng.random()
        place(b, bell(rng.uniform(1800, 4500), 0.35), tm, rng.uniform(.12, .3))
    return finish(b, 0.7, 2.0, 6000)

def quake_2():
    b = np.zeros(int(1.9 * sr))
    place(b, boom(1.4, 75, 32, 0.5, 2.5), 0, 1.0)
    n = int(1.3 * sr)
    roar = nrm(svf(noise(n), 700 * 0.3 ** (np.arange(n) / n), 0.7, 'lp')) * dec(1.3, 0.55, 0.02)
    roar *= 0.65 + 0.35 * np.abs(signal.sosfilt(signal.butter(2, 40, 'low', fs=sr, output='sos'), noise(n))) * 2.5
    place(b, roar, 0, 0.7)
    place(b, bell(220, 1.5, (1, 2.76, 5.4), (1, .6, .35), (1.2, .8, .4)), 0.03, 0.45)     # chiêng đồng
    coins(b, np.sort(rng.uniform(0.4, 1.3, 18)), (1800, 4000), 0.15)
    return finish(b, 0.6, 2.2, 4500)

def dash_2():
    b = np.zeros(int(0.45 * sr))
    place(b, whoosh(0.22, 1500, 7000, 1.0, 0.6, arc=False), 0, 0.85)
    for tm, f in [(0.02, 3000), (0.09, 3800), (0.16, 4600)]:
        place(b, bell(f, 0.3), tm, 0.3)
    return finish(b, 0.35, 1.0, 7000)


# ============================================================ quái chết
def die_g():                                         # ghoul: rên ọc ạch, rồi đổ xuống
    b = np.zeros(int(1.2 * sr))
    t = tt(0.9)
    g = saw(150, 55, 0.9, 0.8, 0.02, 6)
    g = svf(g, 700 * 0.45 ** (t / 0.9), 3.0, 'bp') * 2
    g *= (0.6 + 0.4 * np.sin(TAU * 25 * t)) * dec(0.9, 0.5, 0.03)
    place(b, g, 0, 0.9)
    place(b, lp(noise(int(0.3 * sr)), 600) * dec(0.3, 0.12) * 3, 0.05, 0.5)
    place(b, boom(0.25, 80, 40, 0.1), 0.85, 0.5)
    return finish(b, 0.3, 1.2, 3500)

def die_s():                                         # stalker: rít the thé
    b = np.zeros(int(1.0 * sr))
    s = saw(2200, 700, 0.6, 0.7, 0.04, 30)
    s = svf(s, 2500, 2.0, 'bp') * 2
    place(b, s * dec(0.6, 0.3, 0.005), 0, 0.6)
    place(b, hp(noise(int(0.5 * sr)), 4000) * dec(0.5, 0.2), 0, 0.35)
    place(b, boom(0.25, 100, 50, 0.1), 0.5, 0.4)
    return finish(b, 0.35, 1.3, 6000)

def die_b():                                         # Vua Hồn Ma: gào dài rồi vỡ vụn
    b = np.zeros(int(4.5 * sr))
    t = tt(3.0)
    for f0, f1, a in [(330, 110, 0.5), (500, 165, 0.35), (332, 109, 0.3)]:
        v = saw(f0, f1, 3.0, 0.9, 0.012, 5.5)
        v = svf(v, 900 + 500 * np.sin(TAU * 0.4 * t), 2.5, 'bp') * 2
        place(b, v * np.sin(np.pi * t / 3.0) ** 0.6, 0, a)
    place(b, boom(2.6, 80, 28, 0.9, 2.0), 0.2, 0.85)
    for _ in range(70):                                  # tan như thuỷ tinh
        tm = 1.7 + 1.3 * rng.random() ** 1.5
        place(b, bell(rng.uniform(1500, 6000), 0.3), tm, rng.uniform(.05, .2))
    place(b, whoosh(1.8, 300, 3000, 0.8, 0.9, arc=False), 0, 0.2)
    return finish(b, 0.9, 4.5, 3500)

def die_t():                                         # Tiêu Dao Tử: tiếng gầm sụp xuống
    b = np.zeros(int(3.4 * sr))
    t = tt(1.6)
    r = saw(140, 50, 1.6, 0.7, 0.015, 7)
    r = svf(r, 1200 * 0.35 ** (t / 1.6), 1.5, 'lp') * 1.5
    gr = nrm(lp(noise(len(t)), 900)) * (0.5 + 0.5 * np.sin(TAU * 35 * t))
    place(b, (r + 0.5 * gr) * dec(1.6, 0.9, 0.03), 0, 0.8)
    place(b, boom(1.0, 70, 30, 0.35, 2.5), 1.5, 1.0)
    place(b, nrm(lp(noise(int(0.8 * sr)), 800)) * dec(0.8, 0.3), 1.5, 0.45)
    n = int(1.0 * sr); u = np.arange(n) / n
    place(b, nrm(svf(noise(n), 600 * 0.33 ** u, 1.5, 'bp')) * np.sin(np.pi * u) ** 1.5, 1.6, 0.35)   # hơi thở cuối
    return finish(b, 0.7, 3.0, 3500)


# ============================================================ nhạc săn mồi Tiêu Dao Tử (lặp 60s, liền mạch)
def theme():
    T = 60; N = sr * T
    tl = np.arange(N) / sr
    fr = sf.rfftfreq(N, 1 / sr)
    rg = np.random.default_rng(7)

    def lfo(c, ph=0.0): return np.sin(TAU * c * tl / T + ph)
    def snap(f): return np.round(f * T) / T
    def filt(x, H): return sf.irfft(sf.rfft(x, workers=-1) * H, N, workers=-1)
    def lpH(fc, o=2): return 1 / np.sqrt(1 + (fr / fc) ** (2 * o))
    def hpH(fc, o=2): return 1 / np.sqrt(1 + (fc / np.maximum(fr, 1e-3)) ** (2 * o))
    def bpH(fc, bw): return np.exp(-0.5 * ((np.log(np.maximum(fr, 1.0)) - np.log(fc)) / bw) ** 2)
    def wrap_add(buf, sig, t0):
        idx = (np.arange(len(sig)) + int(t0 * sr)) % N; buf[idx] += sig
    def db(x): return 10 ** (x / 20)
    def nm(x): return x / np.std(x)

    # nền: B1 + C2 (quãng hai thứ) + F#2 (tritone), gầm gừ
    drone = np.tanh(1.5 * (np.sin(TAU * snap(61.74) * tl + 0.5 * lfo(3)) + np.sin(TAU * (snap(61.74) + 29 / T) * tl + 0.4 * lfo(5, 1)) +
                           np.sin(TAU * snap(65.41) * tl + 0.4 * lfo(2, 2)) + 0.5 * np.sin(TAU * snap(92.50) * tl) * (0.5 + 0.5 * lfo(2, 1))))
    drone = nm(filt(drone, lpH(300))) * (0.7 + 0.3 * lfo(2))
    growl = np.zeros(N)
    for h in range(1, 13):
        growl += np.sin(TAU * snap(61.74 * h) * tl + 1.5 * h * lfo(7, 0.3)) / h ** 1.1
    growl = nm(filt(growl, lpH(520, 3))) * (0.5 + 0.5 * lfo(5)) ** 2.0

    # nhịp tim: 50 nhịp / 60s, mạnh yếu nhấp nhô
    beat = np.zeros(N)
    lub = np.zeros(int(0.2 * sr))
    place(lub, np.tanh(2 * sine(65, 38, 0.18, 0.7)) * dec(0.18, 0.06), 0, 1.0)
    place(lub, sine(150, 80, 0.06) * dec(0.06, 0.02), 0, 0.35)
    dub = np.tanh(2 * sine(58, 36, 0.16, 0.7)) * dec(0.16, 0.05)
    for i in range(50):
        wrap_add(beat, lub, i * 1.2); wrap_add(beat, 0.6 * dub, i * 1.2 + 0.24)
    beat *= 0.65 + 0.35 * (0.5 + 0.5 * lfo(2, 1.0))

    # dây rít: E5 / F5 (hai thứ) + B5, mỗi giọng có nhịp phồng riêng
    def string(f, c, ph, side):
        s = np.zeros(N)
        for h in range(1, 7):
            ff = snap(f * h * (1 + side * 0.0025))
            s += np.sin(TAU * ff * tl + 0.8 * h * np.sin(TAU * 330 * tl / T + ph)) / h ** 1.2
        return s * np.maximum(0, lfo(c, ph)) ** 3
    strL = nm(filt(string(659.26, 4, 0.5, 1) + string(698.46, 3, 2.1, 1) + 0.6 * string(987.77, 5, 4.0, 1), lpH(4500)))
    strR = nm(filt(string(659.26, 4, 0.5, -1) + string(698.46, 3, 2.1, -1) + 0.6 * string(987.77, 5, 4.0, -1), lpH(4500)))

    # đánh hơi: 3 nhịp khịt khịt, 4 chỗ trong vòng lặp
    sniffL = np.zeros(N); sniffR = np.zeros(N)
    for t0 in (8, 23, 38, 52):
        for j in range(3):
            n = int(0.14 * sr)
            x = svf(rg.standard_normal(n), 2400 * 0.55 ** (np.arange(n) / n), 2.0, 'bp')
            x = x * np.hanning(n) * 4
            pl = rg.uniform(-0.8, 0.8)
            wrap_add(sniffL, x * np.cos((pl + 1) * np.pi / 4), t0 + j * 0.5); wrap_add(sniffR, x * np.sin((pl + 1) * np.pi / 4), t0 + j * 0.5)

    # gầm trượt + riser kéo vào điểm nối vòng lặp
    gr = np.zeros(N)
    for t0, d, f0, f1 in [(14, 4, 110, 55), (44, 4.5, 95, 48)]:
        n = int(d * sr)
        s = signal.sawtooth(phase(f0, f1, d, 0.8, 0.01, 5)) * np.sin(np.pi * np.arange(n) / n) ** 1.5
        wrap_add(gr, lp(s, 500), t0)
    riser = np.zeros(N)
    for t_end, d in [(30, 5), (60, 5.5)]:
        n = int(d * sr); u = np.arange(n) / n
        x = nm(svf(rg.standard_normal(n), 300 * 10 ** u, 1.2, 'bp')) * u ** 2.5
        wrap_add(riser, x, t_end - d)
    hits = np.zeros(N)
    wrap_add(hits, boom(2.0, 72, 33, 0.8, 2.5), 0.0)
    wrap_add(hits, 0.55 * boom(1.5, 80, 36, 0.55, 2.5), 30.0)
    wrap_add(hits, nm(lp(rg.standard_normal(int(1.0 * sr)), 700)) * dec(1.0, 0.3) * 0.3, 0.0)

    # hồi âm vòng (circular) -> vòng lặp không để lại khe
    def rv(x, seed):
        r = np.random.default_rng(seed); n = int(5 * sr); t = np.arange(n) / sr
        h = r.standard_normal(n) * np.exp(-6.9078 * t / 5.0)
        h = signal.sosfilt(signal.butter(1, 3500, 'low', fs=sr, output='sos'), h); h /= np.sqrt(np.sum(h ** 2))
        return sf.irfft(sf.rfft(x, workers=-1) * sf.rfft(h, n=N, workers=-1), N, workers=-1)

    sendL = db(-16) * strL + db(-12) * sniffL + db(-14) * gr + db(-20) * riser + db(-18) * drone
    sendR = db(-16) * strR + db(-12) * sniffR + db(-14) * gr + db(-20) * riser + db(-18) * drone
    wetL, wetR = rv(sendL, 11), rv(sendR, 12)
    dry = db(-5) * drone + db(-12) * growl + db(-3) * beat + db(-14) * gr + db(-20) * riser + db(-4) * hits
    L = dry + db(-22) * strL + db(-14) * sniffL + wetL * db(2)
    R = dry + db(-22) * strR + db(-14) * sniffR + wetR * db(2)
    L = filt(L, hpH(22)); R = filt(R, hpH(22))
    rms = np.sqrt(np.mean(np.concatenate([L, R]) ** 2)); g = db(-16) / rms
    st = np.stack([np.tanh(L * g / 0.95) * 0.95, np.tanh(R * g / 0.95) * 0.95], 1)
    return st


# ============================================================ build
SFX = {}
for sk in (0, 1, 2):
    for name in ('bolt', 'slash', 'burst', 'quake', 'dash'):
        SFX[f'{name}_{sk}'] = globals()[f'{name}_{sk}']
for t in 'gsbt':
    SFX[f'die_{t}'] = globals()[f'die_{t}']

if __name__ == '__main__':
    only = sys.argv[1:]
    for name, fn in SFX.items():
        if only and name not in only: continue
        st = save_mp3(fn(), os.path.join(SFX_DIR, name + '.mp3'))
        print(f'{name:10s} {len(st) / sr:5.2f}s  peak {np.max(np.abs(st)):.2f}', flush=True)
    if not only or 'theme' in only:
        st = save_mp3(theme(), os.path.join(ASSETS, 'music_tdt.mp3'), 160)
        print(f'music_tdt  {len(st) / sr:5.2f}s  peak {np.max(np.abs(st)):.2f}')
