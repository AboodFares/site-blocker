#!/usr/bin/env python3
"""
Focus Timer — Native Messaging Host
Polls the frontmost macOS application every 2 seconds and reports it to the
Chrome extension. When told to block an app, shows a fullscreen always-on-top
overlay that covers every app on screen.
"""

import sys
import json
import struct
import subprocess
import threading
import time
import tkinter as tk


# ─── Native messaging protocol ───────────────────────────────────────────────

def send(obj):
    data = json.dumps(obj, separators=(',', ':')).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('<I', len(data)))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def read_one():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    length = struct.unpack('<I', raw)[0]
    body = sys.stdin.buffer.read(length)
    return json.loads(body)


# ─── Active app detection ─────────────────────────────────────────────────────

def active_app():
    try:
        result = subprocess.run(
            ['osascript', '-e',
             'tell application "System Events" to get name of first process whose frontmost is true'],
            capture_output=True, text=True, timeout=3
        )
        name = result.stdout.strip()
        return name if name else None
    except Exception:
        return None


def poll_loop():
    last = None
    while True:
        app = active_app()
        if app and app != last:
            send({'type': 'activeApp', 'app': app})
            last = app
        time.sleep(2)


# ─── Fullscreen overlay ───────────────────────────────────────────────────────

MESSAGES = [
    'Take a deep breath',
    'Rest your eyes — look at something far away',
    'Grab a glass of water',
    'Stand up and stretch',
    "You've earned this break!",
    'Step away from the screen',
    'Give your mind a rest',
    'Check in with yourself',
    'Roll your shoulders back',
    'Smile — you\'re doing great',
]

BG        = '#07071a'
PURPLE    = '#8b5cf6'
PURPLE_DIM = '#1e1040'
WHITE     = '#ffffff'
DIM       = '#555577'

overlay_root = None
overlay_lock = threading.Lock()


def close_overlay():
    with overlay_lock:
        root = overlay_root
    if root:
        try:
            root.after(0, root.destroy)
        except Exception:
            pass


def show_overlay(app_name, duration_ms, start_ms):
    global overlay_root

    root = tk.Tk()
    with overlay_lock:
        overlay_root = root

    root.configure(bg=BG)
    root.attributes('-fullscreen', True)
    root.attributes('-topmost', True)
    root.overrideredirect(True)
    root.protocol('WM_DELETE_WINDOW', lambda: None)
    root.focus_force()

    W = root.winfo_screenwidth()
    H = root.winfo_screenheight()

    # ── Canvas covers full screen ──────────────────────────────────────────────
    canvas = tk.Canvas(root, width=W, height=H, bg=BG, highlightthickness=0)
    canvas.pack(fill='both', expand=True)

    cx, cy = W // 2, H // 2
    R = 110
    RING_W = 10

    # Badge
    canvas.create_rectangle(cx - 80, cy - 210, cx + 80, cy - 178,
                             fill='#12103a', outline='#3730a3', width=1)
    canvas.create_text(cx, cy - 194, text='FOCUS TIMER',
                       fill='#a5b4fc', font=('Helvetica', 11, 'bold'))

    # App name pill
    canvas.create_rectangle(cx - 70, cy - 165, cx + 70, cy - 140,
                             fill='#0f0f25', outline='#2a2a4a', width=1)
    canvas.create_oval(cx - 58, cy - 157, cx - 50, cy - 149, fill=PURPLE, outline='')
    canvas.create_text(cx + 5, cy - 152, text=app_name,
                       fill='#aaaacc', font=('Helvetica', 12))

    # Title
    canvas.create_text(cx, cy - 100, text='Break', fill='#c4b5fd',
                       font=('Helvetica', 52, 'bold'))
    canvas.create_text(cx, cy - 44, text='Time', fill='#f472b6',
                       font=('Helvetica', 52, 'bold italic'))

    # Subtitle
    canvas.create_text(cx, cy + 5, text="Step away for a moment — you've earned it.",
                       fill=DIM, font=('Helvetica', 13))

    # Ring track
    x0, y0 = cx - R - RING_W, cy + 50 - R - RING_W
    x1, y1 = cx + R + RING_W, cy + 50 + R + RING_W
    canvas.create_arc(x0, y0, x1, y1, start=0, extent=359.9,
                      outline=PURPLE_DIM, width=RING_W, style='arc')

    # Ring progress arc (starts at top = 90°, drains clockwise = negative extent)
    ring = canvas.create_arc(x0, y0, x1, y1, start=90, extent=-359.9,
                              outline=PURPLE, width=RING_W, style='arc')

    # Time text inside ring
    time_text = canvas.create_text(cx, cy + 50, text='5:00',
                                   fill=WHITE, font=('Helvetica', 48, 'bold'))
    canvas.create_text(cx, cy + 88, text='REMAINING',
                       fill=DIM, font=('Helvetica', 10))

    # Message
    msg_text = canvas.create_text(cx, cy + 185, text=MESSAGES[0],
                                  fill='#ccccdd', font=('Helvetica', 18))

    # ── Countdown tick ────────────────────────────────────────────────────────

    def tick():
        elapsed   = int(time.time() * 1000) - start_ms
        remaining = max(0, duration_ms - elapsed)
        fraction  = remaining / duration_ms

        mins = remaining // 60000
        secs = (remaining % 60000) // 1000
        canvas.itemconfig(time_text, text=f'{mins}:{secs:02d}')
        canvas.itemconfig(ring, extent=round(-359.9 * fraction, 2))

        if remaining <= 0:
            send({'type': 'breakComplete', 'app': app_name})
            root.after(200, root.destroy)
        else:
            root.after(1000, tick)

    tick()

    # ── Message rotation ──────────────────────────────────────────────────────

    msg_idx = [0]

    def rotate_msg():
        msg_idx[0] = (msg_idx[0] + 1) % len(MESSAGES)
        canvas.itemconfig(msg_text, text=MESSAGES[msg_idx[0]])
        root.after(7000, rotate_msg)

    root.after(7000, rotate_msg)

    root.mainloop()

    with overlay_lock:
        overlay_root = None


# ─── Main ─────────────────────────────────────────────────────────────────────

def read_loop():
    while True:
        msg = read_one()
        if msg is None:
            sys.exit(0)
        msg_type = msg.get('type')
        if msg_type == 'blockApp':
            close_overlay()  # close any existing one first
            t = threading.Thread(
                target=show_overlay,
                args=(msg['app'], msg['durationMs'], msg['startMs']),
                daemon=True,
            )
            t.start()
        elif msg_type == 'unblockApp':
            close_overlay()


if __name__ == '__main__':
    threading.Thread(target=poll_loop, daemon=True).start()
    read_loop()
