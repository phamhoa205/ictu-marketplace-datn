// ==========================================================
// ICTU Marketplace Web Portal - Centralized Configuration
// Load this file BEFORE auth.js on every HTML page.
// ==========================================================
(function (global) {
    const isLocalHost =
        typeof window !== "undefined" &&
        window.location &&
        ["localhost", "127.0.0.1", "", "::1"].includes(window.location.hostname);

    const existing = global.ICTU_CONFIG || {};

    global.ICTU_CONFIG = {
        // Matches default PORT=3000 in backend/server.js
        LOCAL_API_URL: existing.LOCAL_API_URL || "http://localhost:3000/api",
        // Set production Backend URL when deploying Web Portal (Render DATN API)
        PROD_API_URL: existing.PROD_API_URL || "https://ictu-marketplace-datn.onrender.com/api",
        // Optional Google OAuth 2.0 Client ID (leave empty on local dev to use password login cleanly)
        GOOGLE_CLIENT_ID: existing.GOOGLE_CLIENT_ID || "",
        IBN_EXPLORER_URL: existing.IBN_EXPLORER_URL || "https://ibn.ictu.edu.vn/explorer",
        IS_LOCAL: isLocalHost
    };
})(typeof window !== "undefined" ? window : globalThis);
