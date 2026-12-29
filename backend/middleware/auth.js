const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config();

const jwt = require("jsonwebtoken");

const VALID_ROLES = ["STUDENT", "MERCHANT", "ORGANIZER", "ADMIN", "TEACHER"];

if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET) {
    throw new Error("FATAL: JWT_SECRET environment variable is required in production.");
}

function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret || String(secret).trim() === "") {
        throw new Error("JWT_SECRET environment variable is required.");
    }
    return secret;
}

// ==========================
// Verify JWT Token
// ==========================
function verifyToken(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
        return res.status(401).json({
            error: "No token provided. Please log in."
        });
    }

    const parts = authHeader.split(" ");
    if (parts.length !== 2 || parts[0] !== "Bearer") {
        return res.status(401).json({
            error: "Invalid token format (Bearer token expected)"
        });
    }

    const token = parts[1];

    try {
        const decoded = jwt.verify(token, getJwtSecret());
        req.user = decoded;
        next();
    } catch (error) {
        return res.status(401).json({
            error: "Token invalid or expired. Please log in again."
        });
    }
}

// ==========================
// Generic RBAC Middleware
// ==========================
function requireRoles(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: "Unauthorized" });
        }

        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                error: `Access denied. Required role: ${allowedRoles.join(" or ")}.`
            });
        }

        next();
    };
}

const isAdmin = requireRoles("ADMIN");
const isTeacher = requireRoles("TEACHER");
const isTeacherOrAdmin = requireRoles("TEACHER", "ADMIN");
const isStudent = requireRoles("STUDENT");
const isMerchant = requireRoles("MERCHANT");
const isMerchantOrAdmin = requireRoles("MERCHANT", "ADMIN");
const isOrganizer = requireRoles("ORGANIZER");
const isOrganizerOrAdmin = requireRoles("ORGANIZER", "ADMIN");

module.exports = {
    VALID_ROLES,
    getJwtSecret,
    verifyToken,
    requireRoles,
    isAdmin,
    isTeacher,
    isTeacherOrAdmin,
    isStudent,
    isMerchant,
    isMerchantOrAdmin,
    isOrganizer,
    isOrganizerOrAdmin
};
