const crypto = require("crypto");

const QR_TYPES = {
    EVENT_CHECKIN: "EVENT_CHECKIN",
    VOUCHER_REDEEM: "VOUCHER_REDEEM",
    ESCROW_DELIVERY: "ESCROW_DELIVERY"
};

const MAX_EVENT_QR_TTL_SECONDS = 35;

function getQrHmacSecret() {
    const secret = process.env.QR_HMAC_SECRET;
    if (!secret || String(secret).trim() === "") {
        throw new Error("QR_HMAC_SECRET environment variable is required.");
    }
    return String(secret);
}

function generateEventSecret() {
    return crypto.randomBytes(32).toString("hex");
}

function generateNonce(byteLength = 12) {
    return crypto.randomBytes(byteLength).toString("hex");
}

function buildCanonicalMessage({ type, refId, nonce, exp }) {
    return `${type}|${refId}|${nonce}|${exp}`;
}

function computeHmac(message, secret) {
    return crypto.createHmac("sha256", String(secret)).update(message).digest("hex");
}

function signQrPayload({ type, refId, nonce, exp }, secret) {
    const normalized = {
        type: String(type),
        refId: String(refId),
        nonce: String(nonce || generateNonce()),
        exp: Number(exp)
    };
    const sig = computeHmac(buildCanonicalMessage(normalized), secret);
    return { ...normalized, sig };
}

function verifyQrSignature(payload, secret) {
    if (!payload || typeof payload !== "object" || !secret) return false;
    const { type, refId, nonce, exp, sig } = payload;
    if (
        typeof type !== "string" ||
        (typeof refId !== "string" && typeof refId !== "number") ||
        typeof nonce !== "string" ||
        typeof exp !== "number" ||
        !Number.isFinite(exp) ||
        typeof sig !== "string" ||
        sig.length === 0
    ) {
        return false;
    }

    const expectedHex = computeHmac(
        buildCanonicalMessage({ type, refId: String(refId), nonce, exp }),
        secret
    );

    const expectedBuf = Buffer.from(expectedHex, "utf8");
    const providedBuf = Buffer.from(sig, "utf8");
    if (expectedBuf.length !== providedBuf.length) {
        return false;
    }

    return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function hashQrToken(payloadOrSig) {
    let input;
    if (payloadOrSig && typeof payloadOrSig === "object") {
        input = `${payloadOrSig.type}|${payloadOrSig.refId}|${payloadOrSig.nonce}|${payloadOrSig.exp}|${payloadOrSig.sig}`;
    } else {
        input = String(payloadOrSig || "");
    }
    return crypto.createHash("sha256").update(input).digest("hex");
}

function parseQrInput(raw) {
    if (!raw) return null;
    let obj = raw;
    if (typeof raw === "string") {
        try {
            obj = JSON.parse(raw);
        } catch (_) {
            return null;
        }
    }
    if (!obj || typeof obj !== "object") return null;
    const { type, refId, nonce, exp, sig } = obj;
    if (!type || refId === undefined || refId === null || !nonce || exp === undefined || !sig) {
        return null;
    }
    const numExp = Number(exp);
    if (!Number.isFinite(numExp)) return null;

    return {
        type: String(type),
        refId: String(refId),
        nonce: String(nonce),
        exp: numExp,
        sig: String(sig)
    };
}

function isValidEventTtl(exp, nowSec = Math.floor(Date.now() / 1000)) {
    return nowSec <= exp && exp - nowSec <= MAX_EVENT_QR_TTL_SECONDS;
}

module.exports = {
    QR_TYPES,
    MAX_EVENT_QR_TTL_SECONDS,
    getQrHmacSecret,
    generateEventSecret,
    generateNonce,
    signQrPayload,
    verifyQrSignature,
    hashQrToken,
    parseQrInput,
    isValidEventTtl
};
