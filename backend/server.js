const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });
require("dotenv").config();

const express = require("express");
const cors = require("cors");

const app = express();

// ==========================
// Middleware (Configurable CORS)
// ==========================
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

const isProd = process.env.NODE_ENV === "production";
const localOriginRegex = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

app.use(
    cors({
        origin: (origin, callback) => {
            // Allow requests without Origin header (Mobile App, curl, Postman, server-to-server)
            if (!origin) return callback(null, true);
            if (allowedOrigins.includes(origin)) return callback(null, true);
            if (!isProd && localOriginRegex.test(origin)) return callback(null, true);
            return callback(new Error(`CORS policy blocked origin: ${origin}`));
        },
        methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"]
    })
);

app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ limit: "5mb", extended: true }));

// ==========================
// Core NCKH Routes (Preserved)
// ==========================
app.use("/api/auth", require("./routes/auth"));
app.use("/api/student", require("./routes/student"));
app.use("/api/reward", require("./routes/reward"));

// ==========================
// New DATN Marketplace Routes
// ==========================
app.use("/api/utilities", require("./routes/utilities"));
app.use("/api/marketplace", require("./routes/marketplace"));
app.use("/api/escrow", require("./routes/escrow"));
app.use("/api/events", require("./routes/events"));
app.use("/api/qr", require("./routes/qr"));
app.use("/api/wallet", require("./routes/wallet"));

// ==========================
// Health Check
// ==========================
app.get("/", (req, res) => {
    res.json({
        message: "ICTU Marketplace Blockchain Backend Running",
        status: "OK",
        docs: "/api/reward/status"
    });
});

app.get("/health", (req, res) => {
    res.status(200).json({
        status: "ok",
        service: "ictu-marketplace-api",
        timestamp: new Date().toISOString()
    });
});

// ==========================
// Error Handler
// ==========================
app.use((err, req, res, next) => {
    console.error("Express Error Handler:", err);
    res.status(500).json({
        error: err.message || "Internal Server Error"
    });
});

const db = require("./database/database");
const { syncTransactionsFromIBN } = require("./services/blockchain");
const PORT = process.env.PORT || 3000;

module.exports = app;

if (require.main === module) {
    db.ready
        .then(() => {
            app.listen(PORT, "0.0.0.0", async () => {
                console.log(`Server running on http://0.0.0.0:${PORT}`);
                try {
                    await syncTransactionsFromIBN();
                } catch (syncErr) {
                    console.warn("[IBN Auto-Sync] Startup warning:", syncErr.message);
                }
            });
        })
        .catch((err) => {
            console.error("Failed to initialize database:", err);
            process.exit(1);
        });
}
