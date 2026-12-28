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
    const CMD_SEND_RESET = 0x40;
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

    // Build a message for tests or a simulated board.
    function encodeMessage(id, data) {
        const payload = Array.from(data || [], v => v & 0x7f);
        const size = 3 + payload.length;
        const bytes = [(id | 0x80) & 0xff, (size >> 7) & 0x7f, size & 0x7f];
        for (const v of payload) bytes.push(v);
        return Uint8Array.from(bytes);
    }

    const api = {
        Decoder, Position, encodeMessage,
        PIECE_CHARS, CHAR_CODES,
        MSG_BOARD_DUMP, MSG_FIELD_UPDATE, MSG_SERIALNR, MSG_VERSION,
        CMD_SEND_RESET, CMD_SEND_BRD, CMD_SEND_UPDATE_BRD
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.DgtProtocol = api;
})(typeof window !== 'undefined' ? window : null);
