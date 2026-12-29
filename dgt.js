// DGT electronic chess board serial protocol (9600 baud, 8N1).
// Message format from the board: one byte id (MSB set), two bytes of 7-bit
// length (total size, including the 3 header bytes), then data bytes (MSB 0).
// Fields are numbered 0 to 63 from a8 to h1.
(function (root) {
    'use strict';

    const MSG_BOARD_DUMP = 0x86;   // 64 piece codes, fields 0..63
    const MSG_FIELD_UPDATE = 0x8e; // field number, new piece code
    const MSG_SERIALNR = 0x91;
    const MSG_VERSION = 0x93;
    const MSG_BWTIME = 0x8d;       // DGT clock time message
    const CMD_SEND_RESET = 0x40;
    const CMD_SEND_CLK = 0x41;
    const CMD_SEND_BRD = 0x42;
    const CMD_SEND_UPDATE_BRD = 0x44;

    // DGT piece codes. Codes 7 and 15 are magic pieces; treat them as empty.
    const PIECE_CHARS = {
        0: null,
        1: 'P', 2: 'N', 3: 'B', 4: 'R', 5: 'Q', 6: 'K',
        9: 'p', 10: 'n', 11: 'b', 12: 'r', 13: 'q', 14: 'k'
    };
    const CHAR_CODES = {
        P: 1, N: 2, B: 3, R: 4, Q: 5, K: 6,
        p: 9, n: 10, b: 11, r: 12, q: 13, k: 14
    };

    // Parses a byte stream into messages { id, data }.
    class Decoder {
        constructor() {
            this.buf = [];
            this.expected = 0;
        }
        feed(bytes) {
            const out = [];
            if (!bytes) return out;
            for (let i = 0; i < bytes.length; i++) {
                const b = bytes[i] & 0xff;
                if (!this.expected) {
                    if (!this.buf.length) {
                        if (b & 0x80) this.buf.push(b);
                        continue;
                    }
                    if (this.buf.length === 1) {
                        if (b & 0x80) { this.buf = [b]; continue; }
                        this.buf.push(b);
                        continue;
                    }
                    // Third header byte.
                    if (b & 0x80) { this.buf = [b]; continue; }
                    this.buf.push(b);
                    const size = ((this.buf[1] & 0x7f) << 7) | (this.buf[2] & 0x7f);
                    if (size < 3) {
                        this.buf = [];
                    } else if (size === 3) {
                        out.push({ id: this.buf[0], data: new Uint8Array(0) });
                        this.buf = [];
                    } else {
                        this.expected = size;
                    }
                    continue;
                }
                // Data bytes always have the MSB clear. A byte with the MSB set
                // means a new message started; resync there.
                if (b & 0x80) {
                    this.buf = [b];
                    this.expected = 0;
                    continue;
                }
                this.buf.push(b);
                if (this.buf.length === this.expected) {
                    const raw = this.buf;
                    const id = raw[0];
                    const data = new Uint8Array(raw.length - 3);
                    for (let k = 3; k < raw.length; k++) data[k - 3] = raw[k];
                    out.push({ id, data });
                    this.buf = [];
                    this.expected = 0;
                }
            }
            return out;
        }
    }

    // Current piece placement as the board reports it.
    class Position {
        constructor() {
            this.fields = new Array(64).fill(0);
        }
        reset() {
            this.fields.fill(0);
        }
        // Applies a board dump or a field update. Returns true when the
        // placement changed.
        apply(message) {
            if (!message) return false;
            if (message.id === MSG_BOARD_DUMP) {
                if (!message.data || message.data.length < 64) return false;
                for (let i = 0; i < 64; i++) this.fields[i] = message.data[i] & 0x7f;
                return true;
            }
            if (message.id === MSG_FIELD_UPDATE) {
                if (!message.data || message.data.length < 2) return false;
                const field = message.data[0];
                if (field >= 0 && field < 64) {
                    this.fields[field] = message.data[1] & 0x7f;
                    return true;
                }
            }
            return false;
        }
        // 8x8 placement with row 0 = rank 8 and col 0 = file a. Empty squares
        // are null; pieces are FEN letters.
        board() {
            const rows = [];
            for (let r = 0; r < 8; r++) {
                const row = [];
                for (let c = 0; c < 8; c++) {
                    row.push(PIECE_CHARS[this.fields[r * 8 + c]] || null);
                }
                rows.push(row);
            }
            return rows;
        }
    }

    function bcd(v) {
        const tens = (v >> 4) & 0x0f;
        const ones = v & 0x0f;
        if (tens > 9 || ones > 9) return null;
        return tens * 10 + ones;
    }

    // Decode a clock time message from the board (DGT3000 or DGT XL on the
    // board cable). Returns { connected: false } when the board reports that
    // no clock is connected, or { connected: true, running, ...left, right }
    // with the times in seconds. Left is White and right is Black on a normal
    // board setup. Returns null for clock ack messages and other messages.
    function parseClock(message) {
        if (!message || message.id !== MSG_BWTIME || !message.data || message.data.length < 7) return null;
        const d = message.data;
        // A clock ack message has 0x0a in the low nibble of byte 3 or 6.
        if ((d[0] & 0x0f) === 0x0a || (d[3] & 0x0f) === 0x0a) return null;
        // An empty clock message (all zeroes) is not a valid reading.
        if (!d[0] && !d[1] && !d[2] && !d[3] && !d[4] && !d[5] && !d[6]) return null;
        const status = d[6];
        if (status & 0x20) return { connected: false };
        const rh = d[0] & 0x0f;
        const rm = bcd(d[1]);
        const rs = bcd(d[2]);
        const lh = d[3] & 0x0f;
        const lm = bcd(d[4]);
        const ls = bcd(d[5]);
        if (rh > 9 || rm === null || rs === null || lh > 9 || lm === null || ls === null) return null;
        if (rm > 59 || rs > 59 || lm > 59 || ls > 59) return null;
        return {
            connected: true,
            running: !!(status & 0x01),
            batteryLow: !!(status & 0x04),
            rightTurn: !!(status & 0x08),
            leftTurn: !!(status & 0x10),
            left: {
                seconds: lh * 3600 + lm * 60 + ls,
                flag: !!(d[3] & 0x10),
                flagShown: !!(d[3] & 0x40),
                timePerMove: !!(d[3] & 0x20)
            },
            right: {
                seconds: rh * 3600 + rm * 60 + rs,
                flag: !!(d[0] & 0x10),
                flagShown: !!(d[0] & 0x40),
                timePerMove: !!(d[0] & 0x20)
            }
        };
    }

    // Build a message for tests or a simulated board.
    function encodeMessage(id, data) {
        const payload = Array.from(data || [], v => v & 0x7f);
        const size = 3 + payload.length;
        const bytes = [(id | 0x80) & 0xff, (size >> 7) & 0x7f, size & 0x7f];
        for (const v of payload) bytes.push(v);
        return Uint8Array.from(bytes);
    }

    const api = {
        Decoder, Position, encodeMessage, parseClock,
        PIECE_CHARS, CHAR_CODES,
        MSG_BOARD_DUMP, MSG_FIELD_UPDATE, MSG_SERIALNR, MSG_VERSION, MSG_BWTIME,
        CMD_SEND_RESET, CMD_SEND_CLK, CMD_SEND_BRD, CMD_SEND_UPDATE_BRD
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.DgtProtocol = api;
})(typeof window !== 'undefined' ? window : null);
