// ===== Import Dependencies =====
const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.join(__dirname, ".env") });
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const express = require("express");
const ProFitnessFAQ = require("./faq-data");
const cors = require("cors");
const bodyParser = require("body-parser");
const mongoose = require("mongoose");
const { OAuth2Client } = require("google-auth-library");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const QRCode = require("qrcode");
const nodemailer = require("nodemailer");
const rateLimit = require("express-rate-limit");
const { getContactEmail, isResendConfigured, sendEmail } = require("./email");
const { sendEmailOtp, verifyEmailOtp } = require("./supabase-auth");
const {
  isWhatsAppConfigured,
  isTurfBookingWhatsAppConfigured,
  sendWhatsAppOtp,
  sendTurfBookingConfirmation
} = require("./whatsapp");

// ===== App Setup =====
const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
const FRONTEND_DIR = path.join(__dirname, "..", "frontend");
const hasFrontend = fs.existsSync(FRONTEND_DIR);
const googleOAuthClient = new OAuth2Client();
const ADMIN_DATA_DATABASE_NAME = "profitnessgym";
const ADMIN_EMAIL_COLLECTION_NAME = "admin mail";
const USER_EMAIL_COLLECTION_NAME = "user mail";
const USER_PHONE_COLLECTION_NAME = "user number";
const STAFF_EMAIL_COLLECTION_NAME = "staff mail";
const EMAIL_ALLOWLIST_FIELDS = Object.freeze(["MAIL", "mail", "EMAIL", "email"]);
const STAFF_EMAIL_COLLECTIONS = Object.freeze({
  trainer: "trainer mail",
  receptionist: "receptionist mail",
  "turf-staff": "turf staff mail"
});
const STAFF_ROLES = Object.freeze(Object.keys(STAFF_EMAIL_COLLECTIONS));
const STAFF_ROLE_LABELS = Object.freeze({
  trainer: "Trainer",
  receptionist: "Receptionist",
  "turf-staff": "Turf Staff"
});
const STAFF_ALLOWLIST_COLLECTION_NAME = "staff_allowlist";
const USER_PHONE_AUTHENTICATOR_COLLECTION_NAME = "user_phone_authenticators";
const PHONE_LOGIN_OTP_COLLECTION_NAME = "phone_login_otps";
const PHONE_OTP_LIFETIME_MS = 10 * 60 * 1000;
const PHONE_OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const PHONE_OTP_MAX_ATTEMPTS = 5;
const TURF_CHECK_IN_EARLY_MS = 15 * 60 * 1000;
const USER_EMAIL_OTP_COLLECTION_NAME = "user_email_login_otps";
const ADMIN_EMAIL_OTP_COLLECTION_NAME = "admin_email_login_otps";
const contactSubmissionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many contact submissions. Please try again later." }
});
const turfCheckoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many turf booking attempts. Please try again later." }
});
const turfPassLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many turf pass checks. Please try again later." }
});
const faqSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many FAQ searches. Please try again later." }
});
const ADMIN_HIDDEN_COLLECTIONS = new Set([
  "admin_allowlist",
  "passwordcredentials",
  "passwordresettokens",
  USER_PHONE_AUTHENTICATOR_COLLECTION_NAME,
  PHONE_LOGIN_OTP_COLLECTION_NAME,
  "user_phone_enrollment_tokens",
  USER_EMAIL_OTP_COLLECTION_NAME,
  ADMIN_EMAIL_OTP_COLLECTION_NAME,
  STAFF_EMAIL_COLLECTION_NAME,
  ...Object.values(STAFF_EMAIL_COLLECTIONS),
  STAFF_ALLOWLIST_COLLECTION_NAME
]);
const ADMIN_DATASET_LABELS = {
  "members sheet 1": "Members Sheet 1",
  "members sheet 2": "Members Sheet 2",
  "members sheet 3": "Members Sheet 3",
  evening: "Evening",
  morning: "Morning",
  turf_bookings: "Turf Bookings"
};

async function getAdminDatasetCollections() {
  const collections = await getGymDatabase().listCollections({}, { nameOnly: true }).toArray();
  return collections
    .map(({ name }) => name)
    .filter((name) => !name.startsWith("system.") && !ADMIN_HIDDEN_COLLECTIONS.has(name))
    .sort((left, right) => left.localeCompare(right))
    .map((name) => ({
      name,
      label: ADMIN_DATASET_LABELS[name] ||
        name.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
    }));
}

async function getAdminDataset(name) {
  if (typeof name !== "string") return null;
  const collections = await getAdminDatasetCollections();
  return collections.find((collection) => collection.name === name) || null;
}

async function getAdminDatasetFields(collection, collectionName) {
  const fields = await collection.aggregate([
    {
      $project: {
        fields: {
          $map: {
            input: { $objectToArray: "$$ROOT" },
            as: "field",
            in: "$$field.k"
          }
        }
      }
    },
    { $unwind: "$fields" },
    { $group: { _id: "$fields" } },
    { $sort: { _id: 1 } }
  ]).toArray();
  const fieldNames = fields.map(({ _id }) => _id).filter((field) => field !== "_id");
  if (collectionName === USER_EMAIL_COLLECTION_NAME && !fieldNames.includes("MAIL")) {
    fieldNames.push("MAIL");
  }
  return fieldNames;
}
const authSessionSecret = process.env.AUTH_SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const phoneOtpSecret = process.env.PHONE_OTP_SECRET || authSessionSecret;
if (!process.env.AUTH_SESSION_SECRET) {
  console.warn("AUTH_SESSION_SECRET is unset; active sign-in sessions will expire when the server restarts.");
}

function isValidIndianMobile(phone) {
  return typeof phone === "string" && /^\+91[6-9]\d{9}$/.test(phone);
}

function normalizeIndianMobile(phone) {
  if (typeof phone !== "string") return null;
  const trimmedPhone = phone.trim();
  const localNumber = /^\+91[6-9]\d{9}$/.test(trimmedPhone)
    ? trimmedPhone.slice(3)
    : /^[6-9]\d{9}$/.test(trimmedPhone)
      ? trimmedPhone
      : null;
  return localNumber ? `+91${localNumber}` : null;
}

function getGymDatabase() {
  return mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true }).db;
}

async function isEmailInAllowlist(collectionName, email) {
  const emailPattern = new RegExp(`^${escapeRegex(email.trim())}$`, "i");
  const query = {
    $or: EMAIL_ALLOWLIST_FIELDS.map((field) => ({ [field]: emailPattern }))
  };
  return Boolean(await getGymDatabase().collection(collectionName).findOne(query, {
    projection: { _id: 1 }
  }));
}

function getStaffEmailCollectionName(staffRole) {
  return Object.prototype.hasOwnProperty.call(STAFF_EMAIL_COLLECTIONS, staffRole)
    ? STAFF_EMAIL_COLLECTIONS[staffRole]
    : null;
}

async function isEmailAccountAllowed(role, email, staffRole) {
  if (role === "staff") {
    const collectionName = getStaffEmailCollectionName(staffRole);
    return collectionName ? isEmailInAllowlist(collectionName, email) : false;
  }
  const collectionName = {
    user: USER_EMAIL_COLLECTION_NAME,
    admin: ADMIN_EMAIL_COLLECTION_NAME
  }[role];
  return collectionName ? isEmailInAllowlist(collectionName, email) : false;
}

async function isUserPhoneAllowlisted(phone) {
  const normalizedPhone = normalizeIndianMobile(phone);
  if (!normalizedPhone) return false;
  const localNumber = normalizedPhone.slice(3);
  return Boolean(await getGymDatabase().collection(USER_PHONE_COLLECTION_NAME).findOne({
    Number: {
      $in: [
        Number(localNumber),
        localNumber,
        normalizedPhone,
        `91${localNumber}`
      ]
    }
  }));
}

async function isStaffPhoneAllowlisted(phone) {
  const normalizedPhone = normalizeIndianMobile(phone);
  if (!normalizedPhone) return false;
  return Boolean(await StaffAllowlist.exists({
    phone: normalizedPhone,
    enabled: { $ne: false }
  }));
}

async function isPhoneAllowlisted(role, phone) {
  if (role === "admin") {
    return Boolean(await AdminAllowlist.exists({
      phone,
      enabled: { $ne: false }
    }));
  }
  if (role === "staff") return isStaffPhoneAllowlisted(phone);
  return isUserPhoneAllowlisted(phone);
}

function hashPhoneOtp(role, phone, code) {
  return crypto.createHmac("sha256", phoneOtpSecret)
    .update(`${role}:${phone}:${code}`)
    .digest("hex");
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidEmail(email) {
  return typeof email === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function createSmtpTransport() {
  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_FROM || (SMTP_USER && !SMTP_PASS) || (!SMTP_USER && SMTP_PASS)) {
    return null;
  }

  const options = {
    host: SMTP_HOST,
    port: Number(SMTP_PORT) || 587,
    secure: SMTP_SECURE === "true"
  };
  if (SMTP_USER) {
    options.auth = { user: SMTP_USER, pass: SMTP_PASS };
  }
  return nodemailer.createTransport(options);
}

function base64UrlEncode(value) {
  return Buffer.from(value).toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function createAuthToken(email, role, phone, staffRole) {
  const payload = base64UrlEncode(JSON.stringify({
    email,
    role,
    ...(phone ? { phone } : {}),
    ...(staffRole ? { staffRole } : {}),
    expiresAt: Date.now() + 8 * 60 * 60 * 1000
  }));
  const signature = crypto.createHmac("sha256", authSessionSecret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function readAuthToken(req) {
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith("pro_fitness_session="));
  if (!cookie) return null;

  const token = cookie.slice("pro_fitness_session=".length);
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  const expected = crypto.createHmac("sha256", authSessionSecret).update(payload).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    const hasEmail = typeof data.email === "string" && data.email.length > 0;
    const hasRolePhone = ["admin", "user", "staff"].includes(data.role) && isValidIndianMobile(data.phone);
    const hasValidStaffRole = data.role === "staff" && STAFF_ROLES.includes(data.staffRole);
    if ((!hasEmail && !hasRolePhone) || !["user", "admin", "staff"].includes(data.role) ||
        (data.role === "staff" && !hasValidStaffRole) ||
        (data.role !== "staff" && data.staffRole !== undefined) ||
        typeof data.expiresAt !== "number" || data.expiresAt <= Date.now()) {
      return null;
    }
    return {
      email: data.email || null,
      role: data.role,
      phone: data.phone || null,
      staffRole: data.staffRole || null
    };
  } catch {
    return null;
  }
}

function setAuthSession(req, res, email, role, phone, staffRole) {
  const crossOriginFrontend = Boolean(process.env.FRONTEND_ORIGIN);
  res.cookie("pro_fitness_session", createAuthToken(email, role, phone, staffRole), {
    httpOnly: true,
    secure: req.secure || process.env.NODE_ENV === "production" || crossOriginFrontend,
    sameSite: crossOriginFrontend ? "none" : "lax",
    path: "/",
    maxAge: 8 * 60 * 60 * 1000
  });
}

async function isAccountAllowed(accountType, email) {
  if (accountType === "staff") {
    return Boolean(await StaffAllowlist.exists({
      email: email.toLowerCase(),
      enabled: { $ne: false }
    }));
  }
  if (accountType === "admin") {
    const [listedByEmail, allowlisted] = await Promise.all([
      isEmailInAllowlist(ADMIN_EMAIL_COLLECTION_NAME, email),
      AdminAllowlist.exists({ email, enabled: { $ne: false } })
    ]);
    return Boolean(listedByEmail || allowlisted);
  }

  return isEmailInAllowlist(USER_EMAIL_COLLECTION_NAME, email);
}

async function isAuthorizedAdminSession(session) {
  if (!session || session.role !== "admin") return false;
  if (session.email && await isEmailInAllowlist(
    ADMIN_EMAIL_COLLECTION_NAME,
    session.email.toLowerCase()
  )) {
    return true;
  }
  if (session.email && await AdminAllowlist.exists({
    email: session.email.toLowerCase(),
    enabled: { $ne: false }
  })) {
    return true;
  }
  if (session.phone && isValidIndianMobile(session.phone)) {
    return Boolean(await AdminAllowlist.exists({
      phone: session.phone,
      enabled: { $ne: false }
    }));
  }
  return false;
}

async function isAuthorizedUserSession(session) {
  if (!session || session.role !== "user") return false;
  if (session.email) {
    return isAccountAllowed("user", session.email.toLowerCase());
  }
  return Boolean(session.phone && await isUserPhoneAllowlisted(session.phone));
}

async function isAuthorizedStaffSession(session) {
  if (!session || session.role !== "staff" || !session.email ||
      !getStaffEmailCollectionName(session.staffRole)) return false;
  return isEmailAccountAllowed("staff", session.email.toLowerCase(), session.staffRole);
}

async function isAuthorizedSession(session) {
  if (session?.role === "admin") return isAuthorizedAdminSession(session);
  if (session?.role === "user") return isAuthorizedUserSession(session);
  if (session?.role === "staff") return isAuthorizedStaffSession(session);
  return false;
}

async function isAuthorizedTurfVerifierSession(session) {
  if (session?.role === "admin") return isAuthorizedAdminSession(session);
  return hasTurfVerifierRole(session) && isAuthorizedStaffSession(session);
}

function hasTurfVerifierRole(session) {
  return session?.role === "admin" ||
    (session?.role === "staff" && session.staffRole === "turf-staff");
}

const passwordResetRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many password setup requests. Please try again later." }
});

const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many password reset attempts. Please try again later." }
});

const phoneOtpRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many WhatsApp code requests. Please try again later." }
});

const phoneOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many WhatsApp code attempts. Please try again later." }
});

const userEmailOtpRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many email code requests. Please try again later." }
});

const userEmailOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many email code attempts. Please try again later." }
});

const adminEmailOtpRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many email code requests. Please try again later." }
});

const adminEmailOtpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many email code attempts. Please try again later." }
});

const googleLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many Google sign-in attempts. Please try again later." }
});

// ===== Middleware =====
const frontendOrigins = (process.env.FRONTEND_ORIGIN || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
app.use(cors({
  origin: (origin, callback) => callback(null, !origin || frontendOrigins.includes(origin)),
  credentials: true
}));
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

app.use(async (req, res, next) => {
  const session = readAuthToken(req);
  const isAdminPage = req.path === "/admin" || req.path === "/admin.html";
  const isUserPage = req.path === "/profile" || req.path === "/profile.html";
  const isStaffPage = req.path === "/staff" || req.path === "/staff.html";
  const isStaffPreview = isStaffPage && req.query.preview === "1";
  const isAdminStaffProfile = isStaffPage && Boolean(req.query.adminView);
  const isUserManagementApi = req.path === "/api/users" ||
    req.path.startsWith("/api/users/");
  const isAdminSessionApi = req.path === "/api/admin/session";
  const isAdminStaffApi = req.path === "/api/admin/staff" ||
    req.path.startsWith("/api/admin/staff/");
  const isAdminDatasetApi = req.path === "/api/admin/datasets" ||
    req.path.startsWith("/api/admin/datasets/");
  const isStaffSessionApi = req.path === "/api/staff/session";
  const isTurfPassCheckInApi = req.path === "/api/staff/turf-bookings/check-in";

  if (session && (isStaffPage || isStaffSessionApi || isTurfPassCheckInApi)) {
    try {
      await connectToMongoDB();
    } catch (error) {
      console.error("Staff request could not connect to MongoDB:", error.message);
      return res.status(503).json({
        success: false,
        message: "Staff access is temporarily unavailable."
      });
    }
  }

  if (isAdminPage && !(await isAuthorizedAdminSession(session))) {
    return res.redirect("/signin-admin.html");
  }
  if (isUserPage && !(await isAuthorizedUserSession(session))) {
    return res.redirect("/signin-user.html");
  }
  if (isAdminStaffProfile && !(await isAuthorizedAdminSession(session))) {
    return res.redirect("/signin-admin.html");
  }
  if (isStaffPage && !isAdminStaffProfile && !isStaffPreview &&
      !(await isAuthorizedStaffSession(session))) {
    return res.redirect("/signin-staff.html");
  }
  if (isUserManagementApi && !(await isAuthorizedAdminSession(session))) {
    return res.status(401).json({ success: false, message: "Admin sign-in is required." });
  }
  if (isAdminDatasetApi && !(await isAuthorizedAdminSession(session))) {
    return res.status(401).json({ success: false, message: "Admin sign-in is required." });
  }
  if (isAdminSessionApi && !(await isAuthorizedAdminSession(session))) {
    return res.status(401).json({ success: false, message: "Admin sign-in is required." });
  }
  if (isAdminStaffApi && !(await isAuthorizedAdminSession(session))) {
    return res.status(401).json({ success: false, message: "Admin sign-in is required." });
  }
  if (isStaffSessionApi && !(await isAuthorizedStaffSession(session))) {
    return res.status(401).json({ success: false, message: "Staff sign-in is required." });
  }
  if (isTurfPassCheckInApi) {
    if (!session) {
      return res.status(401).json({
        success: false,
        message: "Turf staff sign-in is required to verify entry passes."
      });
    }
    if (!(await isAuthorizedTurfVerifierSession(session))) {
      return res.status(403).json({
        success: false,
        message: "Turf staff sign-in is required to verify entry passes."
      });
    }
  }
  req.authSession = session;
  next();
});

// ===== Email and Password Authentication =====
app.post("/api/auth/logout", (req, res) => {
  const crossOriginFrontend = Boolean(process.env.FRONTEND_ORIGIN);
  res.clearCookie("pro_fitness_session", {
    httpOnly: true,
    secure: req.secure || process.env.NODE_ENV === "production" || crossOriginFrontend,
    sameSite: crossOriginFrontend ? "none" : "lax",
    path: "/"
  });
  res.json({ success: true });
});

app.get("/api/staff/session", async (req, res) => {
  res.json({
    success: true,
    email: req.authSession.email,
    phone: req.authSession.phone,
    staffRole: req.authSession.staffRole
  });
});

app.get("/api/auth/session", async (req, res) => {
  if (!req.authSession) {
    return res.status(401).json({ success: false, message: "Sign-in is required." });
  }
  try {
    await connectToMongoDB();
    if (!(await isAuthorizedSession(req.authSession))) {
      return res.status(401).json({ success: false, message: "Sign-in is required." });
    }
    return res.json({
      success: true,
      role: req.authSession.role,
      staffRole: req.authSession.staffRole || null,
      email: req.authSession.email || null
    });
  } catch (error) {
    console.error("Unable to validate the current account session:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to verify sign-in right now."
    });
  }
});

function createEmailOtpRequestHandler(accountType) {
  return async (req, res) => {
    const { email } = req.body || {};
    const staffRole = accountType === "staff" ? req.body?.staffRole : undefined;
    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address." });
    }
    if (accountType === "staff" && !STAFF_ROLES.includes(staffRole)) {
      return res.status(400).json({
        success: false,
        message: "Choose Trainer, Receptionist, or Turf Staff before signing in."
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    try {
      await connectToMongoDB();
      if (!await isEmailAccountAllowed(accountType, normalizedEmail, staffRole)) {
        if (accountType === "staff") {
          return res.status(403).json({
            success: false,
            message: `This email is not allowlisted for ${STAFF_ROLE_LABELS[staffRole]} access.`
          });
        }
        return res.json({
          success: true,
          message: "If the email belongs to an authorized account, a sign-in code will be sent."
        });
      }

      await sendEmailOtp(normalizedEmail);

      res.json({
        success: true,
        message: accountType === "staff"
          ? `A sign-in code was sent to ${normalizedEmail}.`
          : "If the email belongs to an authorized account, a sign-in code will be sent."
      });
    } catch (error) {
      console.error(
        `${accountType} Supabase email sign-in request failed:`,
        error.status || error.code || error.message
      );
      res.status(error.status === 429 ? 429 : 503).json({
        success: false,
        message: error.status === 429
          ? "Too many sign-in code requests. Please try again later."
          : error.code === "SUPABASE_NOT_CONFIGURED"
            ? "Email sign-in is not configured on the server."
          : "Unable to send a sign-in code right now. Please try again later."
      });
    }
  };
}

function createEmailOtpVerifyHandler(accountType) {
  return async (req, res) => {
    const { email, code } = req.body || {};
    const staffRole = accountType === "staff" ? req.body?.staffRole : undefined;
    if (!isValidEmail(email) || typeof code !== "string" || !/^\d{6}$/.test(code)) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid email address and six-digit sign-in code."
      });
    }
    if (accountType === "staff" && !STAFF_ROLES.includes(staffRole)) {
      return res.status(400).json({
        success: false,
        message: "Choose Trainer, Receptionist, or Turf Staff before signing in."
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    try {
      await connectToMongoDB();
      if (!await isEmailAccountAllowed(accountType, normalizedEmail, staffRole)) {
        return res.status(401).json({
          success: false,
          message: "The email or sign-in code is incorrect or expired."
        });
      }

      const { user } = await verifyEmailOtp(normalizedEmail, code);
      const verifiedEmail = user?.email?.trim().toLowerCase();
      if (verifiedEmail !== normalizedEmail ||
          !await isEmailAccountAllowed(accountType, normalizedEmail, staffRole)) {
        return res.status(401).json({
          success: false,
          message: "The email or sign-in code is incorrect or expired."
        });
      }

      setAuthSession(req, res, normalizedEmail, accountType, null, staffRole);
      res.json({
        success: true,
        email: normalizedEmail,
        ...(staffRole ? { staffRole } : {})
      });
    } catch (error) {
      const invalidCode = [400, 401, 403, 422].includes(error.status);
      console.error(
        `${accountType} Supabase email sign-in verification failed:`,
        error.status || error.code || error.message
      );
      res.status(invalidCode ? 401 : 503).json({
        success: false,
        message: invalidCode
          ? "The email or sign-in code is incorrect or expired."
          : "Unable to verify the sign-in code right now. Please try again later."
      });
    }
  };
}

app.post(
  "/api/auth/email/user/request-code",
  userEmailOtpRequestLimiter,
  createEmailOtpRequestHandler("user")
);
app.post(
  "/api/auth/email/user/verify-code",
  userEmailOtpVerifyLimiter,
  createEmailOtpVerifyHandler("user")
);
app.post(
  "/api/auth/email/admin/request-code",
  adminEmailOtpRequestLimiter,
  createEmailOtpRequestHandler("admin")
);
app.post(
  "/api/auth/email/admin/verify-code",
  adminEmailOtpVerifyLimiter,
  createEmailOtpVerifyHandler("admin")
);
app.post(
  "/api/auth/email/staff/request-code",
  adminEmailOtpRequestLimiter,
  createEmailOtpRequestHandler("staff")
);
app.post(
  "/api/auth/email/staff/verify-code",
  adminEmailOtpVerifyLimiter,
  createEmailOtpVerifyHandler("staff")
);

app.post("/api/login", (req, res, next) => {
  const body = req.body || {};
  if (body.code !== undefined && typeof body.code !== "string") {
    return res.status(400).json({
      success: false,
      message: "Enter the six-digit email sign-in code as text."
    });
  }
  const hasCode = body.code !== undefined;
  const limiter = hasCode ? userEmailOtpVerifyLimiter : userEmailOtpRequestLimiter;
  const handler = hasCode
    ? createEmailOtpVerifyHandler("user")
    : createEmailOtpRequestHandler("user");
  return limiter(req, res, () => handler(req, res, next));
});

app.post("/api/register", (req, res) => {
  res.status(410).json({
    success: false,
    message: "Public registration is not available. User access is managed by the gym; use email or WhatsApp OTP sign-in."
  });
});

async function getPhoneOtpCollection() {
  const collection = getGymDatabase().collection(PHONE_LOGIN_OTP_COLLECTION_NAME);
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return collection;
}

app.post("/api/auth/phone/:role/request-code", phoneOtpRequestLimiter, async (req, res) => {
  const { role } = req.params;
  if (role === "staff") {
    return res.status(403).json({
      success: false,
      message: "Staff accounts must sign in with their allowlisted email address."
    });
  }
  const phone = normalizeIndianMobile(req.body && req.body.phone);
  if (!["user", "admin", "staff"].includes(role) || !phone) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid 10-digit Indian mobile number, with or without the +91 prefix."
    });
  }

  const genericResponse = {
    success: true,
    message: "If this number is on the allowlist, a sign-in code has been sent via WhatsApp."
  };
  try {
    if (!await isPhoneAllowlisted(role, phone)) {
      return res.json(genericResponse);
    }
    if (!isWhatsAppConfigured()) {
      return res.status(503).json({
        success: false,
        message: "WhatsApp sign-in is temporarily unavailable. Please try again later."
      });
    }

    const now = new Date();
    const otpCollection = await getPhoneOtpCollection();
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    const codeHash = hashPhoneOtp(role, phone, code);
    try {
      await otpCollection.findOneAndUpdate(
        {
          _id: `${role}:${phone}`,
          createdAt: { $lte: new Date(now.getTime() - PHONE_OTP_RESEND_COOLDOWN_MS) }
        },
        {
          $set: {
            phone,
            role,
            codeHash,
            createdAt: now,
            expiresAt: new Date(now.getTime() + PHONE_OTP_LIFETIME_MS),
            attempts: 0
          }
        },
        { upsert: true, returnDocument: "after" }
      );
    } catch (error) {
      if (error.code === 11000) return res.json(genericResponse);
      throw error;
    }

    try {
      await sendWhatsAppOtp(phone, code);
    } catch (error) {
      console.error("WhatsApp OTP delivery failed:", {
        status: error.status,
        providerCode: error.providerCode,
        code: error.code
      });
      return res.status(502).json({
        success: false,
        message: "Unable to send a WhatsApp sign-in code right now. Please try again later."
      });
    }
    return res.json(genericResponse);
  } catch (error) {
    console.error("WhatsApp OTP request failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to request a WhatsApp sign-in code right now. Please try again later."
    });
  }
});

app.post("/api/auth/phone/:role/verify-code", phoneOtpVerifyLimiter, async (req, res) => {
  const { role } = req.params;
  if (role === "staff") {
    return res.status(403).json({
      success: false,
      message: "Staff accounts must sign in with their allowlisted email address."
    });
  }
  const phone = normalizeIndianMobile(req.body && req.body.phone);
  const code = req.body && req.body.code;
  if (!["user", "admin", "staff"].includes(role) || !phone || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid phone number and six-digit WhatsApp code."
    });
  }

  try {
    const otpCollection = await getPhoneOtpCollection();
    const otpId = `${role}:${phone}`;
    const otp = await otpCollection.findOne({
      _id: otpId,
      expiresAt: { $gt: new Date() },
      attempts: { $lt: PHONE_OTP_MAX_ATTEMPTS }
    });
    const candidateHash = hashPhoneOtp(role, phone, code);
    const storedHash = typeof otp?.codeHash === "string" && /^[a-f0-9]{64}$/.test(otp.codeHash)
      ? Buffer.from(otp.codeHash, "hex")
      : null;
    const candidateHashBytes = Buffer.from(candidateHash, "hex");
    const hashMatches = Boolean(storedHash) &&
      crypto.timingSafeEqual(storedHash, candidateHashBytes);
    if (!otp || !hashMatches) {
      await otpCollection.updateOne(
        { _id: otpId, expiresAt: { $gt: new Date() }, attempts: { $lt: PHONE_OTP_MAX_ATTEMPTS } },
        { $inc: { attempts: 1 } }
      );
      return res.status(401).json({
        success: false,
        message: "The phone number or WhatsApp code is incorrect or expired."
      });
    }

    const consumed = await otpCollection.deleteOne({
      _id: otpId,
      codeHash: candidateHash,
      expiresAt: { $gt: new Date() },
      attempts: { $lt: PHONE_OTP_MAX_ATTEMPTS }
    });
    if (consumed.deletedCount !== 1 || !await isPhoneAllowlisted(role, phone)) {
      return res.status(401).json({
        success: false,
        message: "The phone number or WhatsApp code is incorrect or expired."
      });
    }

    setAuthSession(req, res, null, role, phone);
    return res.json({ success: true, phone });
  } catch (error) {
    console.error("WhatsApp OTP verification failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to verify the WhatsApp code right now. Please try again later."
    });
  }
});

app.post("/api/auth/password/login", (req, res) => {
  res.status(410).json({
    success: false,
    message: "Email/password sign-in is no longer available. Use an email code instead."
  });
});

app.post("/api/auth/password/request-reset", passwordResetRequestLimiter, async (req, res) => {
  const { email, accountType } = req.body || {};
  if (!isValidEmail(email) || accountType !== "admin") {
    return res.status(400).json({
      success: false,
      message: "Enter a valid email address."
    });
  }

  const appBaseUrl = process.env.APP_BASE_URL;
  const transport = createSmtpTransport();
  if (!appBaseUrl || !transport) {
    return res.status(503).json({
      success: false,
      message: "Password setup email is not configured. Please contact the gym."
    });
  }

  let resetUrl;
  try {
    const baseUrl = new URL(appBaseUrl);
    if (!["http:", "https:"].includes(baseUrl.protocol)) {
      throw new Error("APP_BASE_URL must use HTTP or HTTPS.");
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (!(await isAccountAllowed(accountType, normalizedEmail))) {
      return res.json({
        success: true,
        message: "If the email belongs to an authorized account, a password setup link will be sent."
      });
    }

    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    await PasswordResetToken.deleteMany({ email: normalizedEmail, accountType });
    await PasswordResetToken.create({
      email: normalizedEmail,
      accountType,
      tokenHash,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000)
    });

    resetUrl = new URL("/password-reset.html", baseUrl);
    resetUrl.searchParams.set("token", token);
    resetUrl.searchParams.set("type", accountType);
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to: normalizedEmail,
      subject: "Set or reset your Pro Fitness Gym password",
      text: `Use this link within 30 minutes to set or reset your password:\n\n${resetUrl.toString()}\n\nIf you did not request this, you can ignore this email.`
    });

    res.json({
      success: true,
      message: "If the email belongs to an authorized account, a password setup link will be sent."
    });
  } catch (error) {
    console.error("Password setup email failed:", error.message);
    res.status(500).json({
      success: false,
      message: "Unable to send a password setup email right now. Please try again later."
    });
  }
});

app.post("/api/auth/password/reset", passwordResetLimiter, async (req, res) => {
  const { token, password } = req.body || {};
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) ||
      typeof password !== "string" || password.length < 8 || password.length > 128) {
    return res.status(400).json({
      success: false,
      message: "Use a valid setup link and a password between 8 and 128 characters."
    });
  }

  try {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const reset = await PasswordResetToken.findOneAndDelete({
      tokenHash,
      accountType: "admin",
      expiresAt: { $gt: new Date() }
    });
    if (!reset || !(await isAccountAllowed(reset.accountType, reset.email))) {
      return res.status(400).json({
        success: false,
        message: "This password setup link is invalid or expired. Request a new one."
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await PasswordCredential.findOneAndUpdate(
      { email: reset.email, accountType: reset.accountType },
      { $set: { passwordHash } },
      { upsert: true, new: true, runValidators: true }
    );
    res.json({ success: true, message: "Password set successfully. You can now sign in." });
  } catch (error) {
    console.error("Password reset failed:", error.message);
    res.status(500).json({
      success: false,
      message: "Unable to set your password right now. Please try again later."
    });
  }
});

app.get("/api/auth/google/config", (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return res.status(503).json({
      success: false,
      message: "Google sign-in is not configured on the server."
    });
  }

  res.json({ clientId });
});

app.post("/api/auth/google/:role", googleLoginLimiter, async (req, res) => {
  const { credential, accessToken } = req.body || {};
  const { role } = req.params;
  const staffRole = role === "staff" ? req.body?.staffRole : undefined;
  const clientId = process.env.GOOGLE_CLIENT_ID;

  if (role === "staff" && !STAFF_ROLES.includes(staffRole)) {
    return res.status(400).json({
      success: false,
      message: "Choose Trainer, Receptionist, or Turf Staff before signing in."
    });
  }
  if (!clientId) {
    return res.status(503).json({
      success: false,
      message: "Google sign-in is not configured on the server."
    });
  }
  if (!["user", "admin", "staff"].includes(role)) {
    return res.status(400).json({
      success: false, message: "A valid Google sign-in role is required."
    });
  }

  let email;
  if (role === "admin" && typeof accessToken === "string" && accessToken) {
    if (accessToken.length > 8192) {
      return res.status(401).json({
        success: false,
        message: "Google account could not be verified. Please try again."
      });
    }

    try {
      const tokenInfo = await googleOAuthClient.getTokenInfo(accessToken);
      const audience = tokenInfo.audience || tokenInfo.aud;
      const scopes = Array.isArray(tokenInfo.scopes)
        ? tokenInfo.scopes
        : typeof tokenInfo.scope === "string" ? tokenInfo.scope.split(/\s+/) : [];
      const requiredScopes = [
        "openid",
        "https://www.googleapis.com/auth/drive.metadata.readonly",
        "https://www.googleapis.com/auth/spreadsheets"
      ];
      const emailScopeGranted = scopes.includes("email") ||
        scopes.includes("https://www.googleapis.com/auth/userinfo.email");
      if (audience !== clientId || !emailScopeGranted ||
          !requiredScopes.every((scope) => scopes.includes(scope))) {
        return res.status(401).json({
          success: false,
          message: "Google sign-in must include spreadsheet access. Please try again."
        });
      }

      const userInfoResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!userInfoResponse.ok) {
        return res.status(401).json({
          success: false,
          message: "Google account could not be verified. Please try again."
        });
      }
      const userInfo = await userInfoResponse.json();
      email = typeof userInfo.email === "string" ? userInfo.email.trim().toLowerCase() : "";
      if (!email || userInfo.email_verified !== true) {
        return res.status(401).json({
          success: false,
          message: "Use a Google account with a verified email address."
        });
      }
    } catch (error) {
      console.error("Google admin access token verification failed:", error.message);
      return res.status(401).json({
        success: false,
        message: "Google account could not be verified. Please try again."
      });
    }
  } else {
    if (typeof credential !== "string" || !credential || credential.length > 8192) {
      return res.status(400).json({
        success: false,
        message: "A valid Google sign-in credential is required."
      });
    }

    try {
      const ticket = await googleOAuthClient.verifyIdToken({
        idToken: credential,
        audience: clientId
      });
      const payload = ticket.getPayload();
      email = payload?.email?.trim().toLowerCase();
      if (!email || payload?.email_verified !== true) {
        return res.status(401).json({
          success: false,
          message: "Use a Google account with a verified email address."
        });
      }
    } catch (error) {
      console.error("Google ID token verification failed:", error.message);
      return res.status(401).json({
        success: false,
        message: "Google account could not be verified. Please try again."
      });
    }
  }

  try {
    await connectToMongoDB();
    if (!await isEmailAccountAllowed(role, email, staffRole)) {
      return res.status(403).json({
        success: false,
        message: role === "staff"
          ? `This Google account is not allowlisted for ${STAFF_ROLE_LABELS[staffRole]} access.`
          : `This Google account is not authorized for ${role} access.`
      });
    }

    setAuthSession(req, res, email, role, null, staffRole);
    res.json({ success: true, email, ...(staffRole ? { staffRole } : {}) });
  } catch (error) {
    console.error("Google account allowlist lookup failed:", error.message);
    res.status(503).json({
      success: false,
      message: "Unable to verify your allowlist access right now. Please try again."
    });
  }
});

// ===== MongoDB Connection =====
let mongoConnectionPromise;
let staffEmailAllowlistsReady = false;
mongoose.connection.on("disconnected", () => {
  mongoConnectionPromise = null;
  staffEmailAllowlistsReady = false;
});

async function ensureStaffEmailAllowlistCollections() {
  if (staffEmailAllowlistsReady) return;
  const gymDatabase = getGymDatabase();
  for (const collectionName of Object.values(STAFF_EMAIL_COLLECTIONS)) {
    try {
      await gymDatabase.createCollection(collectionName);
    } catch (error) {
      if (error.code !== 48) throw error;
    }
  }
  staffEmailAllowlistsReady = true;
}

async function connectToMongoDB() {
  if (mongoose.connection.readyState === 1) {
    await ensureStaffEmailAllowlistCollections();
    return;
  }
  if (!mongoConnectionPromise) {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is not configured.");
    }
    mongoConnectionPromise = mongoose.connect(process.env.MONGO_URI)
      .then(async () => {
        console.log("✅ Connected to MongoDB Atlas");
        await ensureStaffEmailAllowlistCollections();
        try {
          await Enquiry.createCollection();
        } catch (error) {
          if (error.code !== 48) {
            console.error("Failed to create contact_query collection:", error.message);
          }
        }
        try {
          await TurfBooking.createCollection();
        } catch (error) {
          if (error.code !== 48) throw error;
        }
        await TurfBooking.init();
      })
      .catch((error) => {
        mongoConnectionPromise = null;
        throw error;
      });
  }
  await mongoConnectionPromise;
}

// ===== Define Enquiry Schema & Model =====
const enquirySchema = new mongoose.Schema({
  recordType: { type: String, enum: ["contact", "faq"], default: "contact" },
  name: String,
  phone: String,
  gender: String,
  age: Number,
  fitnessGoal: String,
  message: String,
  membershipPlan: String,
  question: { type: String, maxlength: 250 },
  normalizedQuestion: { type: String, maxlength: 250 },
  answer: { type: String, maxlength: 2000 },
  date: { type: Date, default: Date.now },
});
enquirySchema.index(
  { recordType: 1, normalizedQuestion: 1 },
  {
    unique: true,
    partialFilterExpression: { recordType: "faq", normalizedQuestion: { $type: "string" } }
  }
);

const gymDatabaseConnection = mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true });
const Enquiry = gymDatabaseConnection.model("Enquiry", enquirySchema, "contact_query");

// ===== Define User Schema & Model =====
const userSchema = new mongoose.Schema({
  name: String,
  email: String,
  phone: String,
  gender: String,
  age: Number,
  fitnessGoal: String,
  membershipType: String,
  membershipStatus: { type: String, default: 'Active' },
  joinDate: { type: Date, default: Date.now },
  address: String,
  notes: String,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

const User = mongoose.model("User", userSchema);

const adminAllowlistSchema = new mongoose.Schema({
  email: {
    type: String,
    lowercase: true,
    trim: true,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  },
  phone: {
    type: String,
    match: /^\+91[6-9]\d{9}$/
  },
  enabled: { type: Boolean, default: true }
}, { collection: "admin_allowlist" });
adminAllowlistSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } } }
);
adminAllowlistSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: "string" } } }
);
const AdminAllowlist = mongoose.model("AdminAllowlist", adminAllowlistSchema);

const staffAllowlistSchema = new mongoose.Schema({
  name: { type: String, trim: true, maxlength: 80 },
  email: {
    type: String,
    lowercase: true,
    trim: true,
    maxlength: 120,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  },
  phone: {
    type: String,
    match: /^\+91[6-9]\d{9}$/
  },
  enabled: { type: Boolean, default: true }
}, { collection: STAFF_ALLOWLIST_COLLECTION_NAME });
staffAllowlistSchema.pre("validate", function () {
  if (!this.email && !this.phone) {
    this.invalidate("email", "A staff allowlist entry must include an email or phone number.");
  }
});
staffAllowlistSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } } }
);
staffAllowlistSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: "string" } } }
);
const StaffAllowlist = mongoose.model("StaffAllowlist", staffAllowlistSchema);

const passwordCredentialSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  accountType: { type: String, required: true, enum: ["user", "admin"] },
  passwordHash: { type: String, required: true }
});
passwordCredentialSchema.index({ email: 1, accountType: 1 }, { unique: true });
const PasswordCredential = mongoose.model("PasswordCredential", passwordCredentialSchema);

const passwordResetTokenSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  accountType: { type: String, required: true, enum: ["user", "admin"] },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true }
});
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const PasswordResetToken = mongoose.model("PasswordResetToken", passwordResetTokenSchema);

const turfBookingSchema = new mongoose.Schema({
  bookingId: { type: String, required: true, unique: true },
  gateway: { type: String, required: true, enum: ["cashfree", "razorpay", "manual"] },
  providerOrderId: { type: String, required: true, unique: true },
  paymentStatus: {
    type: String,
    required: true,
    enum: ["not_required", "payment_pending", "paid", "payment_failed"],
    default: "not_required"
  },
  bookingStatus: {
    type: String,
    enum: ["pending_payment", "confirmed", "cancelled"],
    default: "pending_payment"
  },
  type: { type: String, required: true, enum: ["Group", "Tournament"] },
  name: { type: String, required: true, maxlength: 120 },
  email: { type: String, required: true, lowercase: true, maxlength: 254 },
  phone: { type: String, required: true, match: /^\+91[6-9]\d{9}$/ },
  whatsappConsent: { type: Boolean, required: true, default: false },
  eventName: { type: String, trim: true, maxlength: 100, default: "" },
  participants: { type: Number, required: true, min: 2, max: 100 },
  notes: { type: String, maxlength: 500, default: "" },
  selectedSlotTimings: [{
    date: { type: String, required: true },
    time: { type: String, required: true }
  }],
  slots: [{
    date: { type: String, required: true },
    time: { type: String, required: true },
    price: { type: Number, required: true }
  }],
  subtotalInPaise: { type: Number, required: true, min: 1 },
  platformFeeInPaise: { type: Number, required: true, min: 0 },
  platformFeeGstInPaise: { type: Number, required: true, min: 0 },
  amountInPaise: { type: Number, required: true, min: 1 },
  paymentId: { type: String, default: "" },
  qrTokenHash: { type: String, default: undefined },
  qrVerificationKeyEncrypted: { type: String, default: undefined },
  qrVerificationProofHash: { type: String, default: undefined },
  passExpiresAt: { type: Date, default: undefined },
  emailDeliveryStatus: { type: String, enum: ["pending", "sent", "failed"], default: "pending" },
  whatsappDeliveryStatus: { type: String, enum: ["pending", "sent", "failed"], default: "pending" },
  checkedInAt: { type: Date, default: null },
  checkedInSlots: [{
    date: { type: String, required: true },
    time: { type: String, required: true },
    checkedInAt: { type: Date, required: true },
    verifiedBy: { type: String, default: "" }
  }]
}, { timestamps: true, collection: "turf_bookings" });
turfBookingSchema.index({ qrTokenHash: 1 }, { unique: true, sparse: true });
turfBookingSchema.index({ bookingStatus: 1, "slots.date": 1 });
turfBookingSchema.index({ "selectedSlotTimings.date": 1 });
const TurfBooking = gymDatabaseConnection.model("TurfBooking", turfBookingSchema);

// ===== Static File Serving =====
if (hasFrontend) {
  app.use(express.static(FRONTEND_DIR));

  // ===== Routes for Pages =====
  app.get("/", (req, res) => res.sendFile(path.join(FRONTEND_DIR, "gym.html")));
  app.get("/gym", (req, res) => res.sendFile(path.join(FRONTEND_DIR, "gym.html")));
  app.get("/services", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "services.html"))
  );
  app.get("/gallery", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "gallery.html"))
  );
  app.get("/teams", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "teams.html"))
  );
  app.get("/contact", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "contact.html"))
  );
  app.get("/faq", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "faq.html"))
  );
  app.get("/turf-booking", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "turf-booking.html"))
  );
  app.get("/turf", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "turf.html"))
  );
  app.get("/admin", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "admin.html"))
  );
  app.get("/profile", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "profile.html"))
  );
  app.get("/signin-user", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "signin-user.html"))
  );
  app.get("/signin-admin", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "signin-admin.html"))
  );
  app.get("/signin-staff", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "signin-staff.html"))
  );
  app.get("/staff", (req, res) =>
    res.sendFile(path.join(FRONTEND_DIR, "staff.html"))
  );
}

const TURF_SLOT_PRICES = Object.freeze({
  "6:00 AM": 800,
  "7:15 AM": 800,
  "8:30 AM": 800,
  "9:45 AM": 800,
  "11:00 AM": 800,
  "12:15 PM": 800,
  "1:30 PM": 800,
  "2:45 PM": 800,
  "4:00 PM": 800,
  "5:15 PM": 1200,
  "6:30 PM": 1200,
  "7:45 PM": 1200,
  "9:00 PM": 1200,
  "10:15 PM": 1200
});
const TURF_TOURNAMENT_SLOT_PRICES = Object.freeze({
  "6:00 AM - 2:00 PM": 6000,
  "3:00 PM - 11:00 PM": 8000
});
const TURF_BOOKING_TIMES = new Set(Object.keys(TURF_SLOT_PRICES));
const TURF_TOURNAMENT_TIMES = new Set(Object.keys(TURF_TOURNAMENT_SLOT_PRICES));
const MEMBERSHIP_PLAN_CATALOG = Object.freeze([
  { id: "daily", name: "Daily Pass", durationDays: 1, priceInRupees: 100 },
  { id: "monthly", name: "Monthly", durationMonths: 1, priceInRupees: 2000 },
  { id: "three-months", name: "3 Months", durationMonths: 3, priceInRupees: 4000 },
  { id: "six-months", name: "6 Months", durationMonths: 6, priceInRupees: 7000 },
  { id: "annual", name: "Annual", durationMonths: 12, priceInRupees: 10000 }
].map((plan) => Object.freeze(plan)));

function getIndiaDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  return Object.fromEntries(parts
    .filter((part) => part.type !== "literal")
    .map(({ type, value }) => [type, value]));
}

function getTurfSlotPrice(time, type) {
  return type === "Tournament"
    ? TURF_TOURNAMENT_SLOT_PRICES[time]
    : TURF_SLOT_PRICES[time];
}

app.get("/api/memberships", (req, res) => {
  res.json({
    success: true,
    branch: "Matwari",
    currency: "INR",
    plans: MEMBERSHIP_PLAN_CATALOG
  });
});

function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getTurfSlotInterval(type, time) {
  if (typeof time !== "string") return null;
  const range = type === "Tournament" ? time.split(" - ") : [time];
  const parseClock = (clock) => {
    const match = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(clock || "");
    if (!match) return null;
    const hour = Number(match[1]) % 12 + (match[3] === "PM" ? 12 : 0);
    return hour * 60 + Number(match[2]);
  };
  const startMinutes = parseClock(range[0]);
  const endMinutes = range.length === 2 ? parseClock(range[1]) : startMinutes + 60;
  return startMinutes === null || endMinutes === null
    ? null
    : { startMinutes, endMinutes };
}

function getTurfSlotWindow(date, type, time) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || "");
  const interval = getTurfSlotInterval(type, time);
  if (!dateMatch || !interval) return null;
  const [, year, month, day] = dateMatch;
  const utcMidnight = Date.UTC(Number(year), Number(month) - 1, Number(day));
  if (new Date(utcMidnight).toISOString().slice(0, 10) !== date) return null;
  const indiaOffsetMs = 330 * 60 * 1000;
  return {
    startAt: new Date(utcMidnight + interval.startMinutes * 60 * 1000 - indiaOffsetMs),
    endAt: new Date(utcMidnight + interval.endMinutes * 60 * 1000 - indiaOffsetMs)
  };
}

function getActiveTurfBookingSlot(booking, now = new Date()) {
  const slots = Array.isArray(booking.slots) && booking.slots.length
    ? booking.slots
    : booking.selectedSlotTimings || [];
  return slots.find((slot) => {
    const window = getTurfSlotWindow(slot.date, booking.type, slot.time);
    return window &&
      now >= new Date(window.startAt.getTime() - TURF_CHECK_IN_EARLY_MS) &&
      now < window.endAt;
  }) || null;
}

function getTurfBookingExpiry(slots, type) {
  return slots
    .map((slot) => getTurfSlotWindow(slot.date, type, slot.time)?.endAt)
    .filter(Boolean)
    .reduce((latest, endAt) => endAt > latest ? endAt : latest, new Date(0));
}

function turfSlotsOverlap(firstType, firstTime, secondType, secondTime) {
  const first = getTurfSlotInterval(firstType, firstTime);
  const second = getTurfSlotInterval(secondType, secondTime);
  return Boolean(first && second &&
    first.startMinutes < second.endMinutes &&
    second.startMinutes < first.endMinutes);
}

function getTurfBookingSlots(booking) {
  if (Array.isArray(booking.selectedSlotTimings) && booking.selectedSlotTimings.length) {
    return booking.selectedSlotTimings;
  }
  return Array.isArray(booking.slots) ? booking.slots : [];
}

function getTurfBookingDateQuery(dateQuery) {
  return {
    $or: [
      { "slots.date": dateQuery },
      { "selectedSlotTimings.date": dateQuery }
    ]
  };
}

function getTurfSlotAvailability(type, date, time, bookings, todayKey, nowMinutes) {
  const booked = bookings.some((booking) =>
    getTurfBookingSlots(booking).some((slot) =>
      slot.date === date && turfSlotsOverlap(type, time, booking.type, slot.time)
    )
  );
  if (booked) return { available: false, status: "booked" };
  if (date < todayKey) return { available: false, status: "past" };
  if (type === "Tournament" && date < addDaysToDateKey(todayKey, 7)) {
    return { available: false, status: "advance_notice" };
  }
  const interval = getTurfSlotInterval(type, time);
  if (type !== "Tournament" && date === todayKey &&
      interval.startMinutes <= nowMinutes + 30) {
    return { available: false, status: "cutoff" };
  }
  return { available: true, status: "available" };
}

app.get("/api/turf/slots", async (req, res) => {
  const type = req.query.type || "Group";
  if (!["Group", "Individual", "Tournament"].includes(type)) {
    return res.status(400).json({ success: false, message: "Choose a valid turf booking type." });
  }

  const startDate = req.query.startDate || req.query.date;
  if (startDate === undefined) {
    const catalog = type === "Tournament" ? TURF_TOURNAMENT_SLOT_PRICES : TURF_SLOT_PRICES;
    return res.json({
      success: true,
      date: null,
      timezone: "Asia/Kolkata",
      availability: "confirmation_required",
      slots: Object.entries(catalog).map(([time, priceInRupees]) => ({ time, priceInRupees }))
    });
  }
  if (typeof startDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    return res.status(400).json({
      success: false,
      message: "Use a turf slot date in YYYY-MM-DD format."
    });
  }
  const parsedDate = new Date(`${startDate}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== startDate) {
    return res.status(400).json({
      success: false,
      message: "The requested turf slot date is invalid."
    });
  }

  const requestedDays = req.query.startDate === undefined
    ? 1
    : Number(req.query.days || 42);
  if (!Number.isInteger(requestedDays) || requestedDays < 1 || requestedDays > 42) {
    return res.status(400).json({
      success: false,
      message: "Request availability for between 1 and 42 days."
    });
  }

  const endDate = addDaysToDateKey(startDate, requestedDays - 1);
  const catalog = type === "Tournament" ? TURF_TOURNAMENT_SLOT_PRICES : TURF_SLOT_PRICES;
  try {
    await connectToMongoDB();
    const bookings = await TurfBooking.find({
      bookingStatus: { $in: ["confirmed", "pending_payment"] },
      ...getTurfBookingDateQuery({ $gte: startDate, $lte: endDate })
    }).select("type slots selectedSlotTimings").lean();
    const indiaNow = getIndiaDateParts();
    const todayKey = `${indiaNow.year}-${indiaNow.month}-${indiaNow.day}`;
    const nowMinutes = Number(indiaNow.hour) * 60 + Number(indiaNow.minute);
    const dates = Array.from({ length: requestedDays }, (_, index) => {
      const date = addDaysToDateKey(startDate, index);
      const slots = Object.entries(catalog).map(([time, priceInRupees]) => ({
        time,
        priceInRupees,
        ...getTurfSlotAvailability(type, date, time, bookings, todayKey, nowMinutes)
      }));
      return {
        date,
        slots,
        fullyBooked: slots.every((slot) => slot.status === "booked"),
        available: slots.some((slot) => slot.available)
      };
    });
    const responseBody = {
      success: true,
      type,
      startDate,
      days: requestedDays,
      timezone: "Asia/Kolkata",
      availability: "live",
      dates
    };
    if (req.query.date !== undefined && req.query.startDate === undefined) {
      responseBody.date = startDate;
      responseBody.slots = dates[0].slots;
      responseBody.fullyBooked = dates[0].fullyBooked;
      responseBody.available = dates[0].available;
    }
    return res.json(responseBody);
  } catch (error) {
    console.error("Unable to load turf slot availability:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to load live turf availability right now. Please try again."
    });
  }
});

function validateTurfBooking(body) {
  if (!body || !["Group", "Tournament"].includes(body.type) ||
      !Array.isArray(body.slots) || !body.slots.length || body.slots.length > 100) {
    return { error: "Select a valid group or tournament booking and at least one slot." };
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = normalizeIndianMobile(body.phone);
  const eventName = typeof body.eventName === "string" ? body.eventName.trim() : "";
  if (body.eventName !== undefined && typeof body.eventName !== "string") {
    return { error: "The optional group or tournament name must be text." };
  }
  if (body.notes !== undefined && typeof body.notes !== "string") {
    return { error: "Booking notes must be text." };
  }
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  const participants = body.participants;
  const maxParticipants = body.type === "Group" ? 30 : 100;
  if (body.whatsappConsent !== true) {
    return { error: "Agree to receive the entry pass on WhatsApp to confirm this booking." };
  }
  if (name.length < 2 || name.length > 120 || !isValidEmail(email) ||
      email.length > 254 || !phone || (eventName.length > 0 && eventName.length < 2) ||
      eventName.length > 100 ||
      !Number.isInteger(participants) || participants < 2 || participants > maxParticipants ||
      notes.length > 500) {
    return { error: "Check your name, email, WhatsApp number, optional event name, and participant count." };
  }

  const indiaNow = getIndiaDateParts();
  const todayKey = `${indiaNow.year}-${indiaNow.month}-${indiaNow.day}`;
  const nowMinutes = Number(indiaNow.hour) * 60 + Number(indiaNow.minute);
  const slotKeys = new Set();
  const slots = [];
  const allowedTimes = body.type === "Tournament" ? TURF_TOURNAMENT_TIMES : TURF_BOOKING_TIMES;
  const minimumBookingDate = body.type === "Tournament"
    ? addDaysToDateKey(todayKey, 7)
    : todayKey;
  for (const slot of body.slots) {
    if (!slot || typeof slot.date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(slot.date) ||
        !allowedTimes.has(slot.time)) {
      return { error: "One or more selected turf slots are invalid. Please select them again." };
    }
    const parsedDate = new Date(`${slot.date}T00:00:00.000Z`);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== slot.date) {
      return { error: "One or more selected dates are invalid." };
    }
    const slotKey = `${slot.date}:${slot.time}`;
    if (slotKeys.has(slotKey)) {
      return { error: "A turf slot cannot be selected more than once." };
    }
    slotKeys.add(slotKey);
    if (slot.date < minimumBookingDate) {
      return {
        error: body.type === "Tournament"
          ? "Tournament sessions must be booked at least 7 days in advance."
          : "Past turf slots cannot be booked."
      };
    }
    const interval = getTurfSlotInterval(body.type, slot.time);
    if (body.type !== "Tournament" && slot.date === todayKey &&
        interval.startMinutes <= nowMinutes + 30) {
      return { error: "Group and Individual sessions must be booked at least 30 minutes ahead." };
    }
    slots.push({ date: slot.date, time: slot.time, price: getTurfSlotPrice(slot.time, body.type) });
  }

  return {
    booking: {
      type: body.type,
      name,
      email,
      phone,
      whatsappConsent: true,
      eventName,
      participants,
      notes,
      slots,
      subtotalInPaise: slots.reduce((total, slot) => total + slot.price * 100, 0)
    }
  };
}

async function findBookedTurfSlotConflicts(booking) {
  const dates = [...new Set(booking.slots.map((slot) => slot.date))];
  await connectToMongoDB();
  const activeBookings = await TurfBooking.find({
    bookingStatus: { $in: ["confirmed", "pending_payment"] },
    ...getTurfBookingDateQuery({ $in: dates })
  }).select("type slots selectedSlotTimings").lean();
  return booking.slots.filter((candidate) =>
    activeBookings.some((existing) =>
      getTurfBookingSlots(existing).some((slot) =>
        slot.date === candidate.date &&
        turfSlotsOverlap(booking.type, candidate.time, existing.type, slot.time)
      )
    )
  );
}

function addTurfBookingFees(booking) {
  const platformFeeInPaise = Math.round(booking.subtotalInPaise * 195 / 10000);
  const platformFeeGstInPaise = Math.round(platformFeeInPaise * 18 / 100);
  return {
    ...booking,
    platformFeeInPaise,
    platformFeeGstInPaise,
    amountInPaise: booking.subtotalInPaise + platformFeeInPaise + platformFeeGstInPaise
  };
}

function isCashfreeConfigured() {
  const environment = process.env.CASHFREE_ENV || "sandbox";
  return Boolean(
    process.env.CASHFREE_APP_ID &&
    process.env.CASHFREE_SECRET_KEY &&
    ["sandbox", "production"].includes(environment)
  );
}

function isRazorpayConfigured() {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

function cashfreeApiBaseUrl() {
  return process.env.CASHFREE_ENV === "production"
    ? "https://api.cashfree.com/pg"
    : "https://sandbox.cashfree.com/pg";
}

function createTurfReturnUrl(bookingId, gateway) {
  const baseUrl = process.env.APP_BASE_URL;
  if (!baseUrl) throw new Error("APP_BASE_URL is not configured.");
  const configuredBaseUrl = new URL(baseUrl);
  if (!["http:", "https:"].includes(configuredBaseUrl.protocol) ||
      configuredBaseUrl.username || configuredBaseUrl.password) {
    throw new Error("APP_BASE_URL must be an HTTP(S) URL without credentials.");
  }
  const returnUrl = new URL("/turf-booking-details.html", configuredBaseUrl);
  returnUrl.searchParams.set("booking_id", bookingId);
  returnUrl.searchParams.set("gateway", gateway);
  return returnUrl.toString();
}

function createTurfPassUrl(token) {
  const baseUrl = process.env.APP_BASE_URL;
  if (!baseUrl) throw new Error("APP_BASE_URL is not configured.");
  const configuredBaseUrl = new URL(baseUrl);
  if (!["http:", "https:"].includes(configuredBaseUrl.protocol) ||
      configuredBaseUrl.username || configuredBaseUrl.password) {
    throw new Error("APP_BASE_URL must be an HTTP(S) URL without credentials.");
  }
  const passUrl = new URL("/turf.html", configuredBaseUrl);
  passUrl.hash = `checkInToken=${encodeURIComponent(token)}`;
  return passUrl.toString();
}

function formatTurfAmount(amountInPaise) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(amountInPaise / 100);
}

function formatTurfBookingSlots(slots) {
  return slots.map(({ date, time }) => {
    const formattedDate = new Date(`${date}T00:00:00.000Z`).toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    });
    return `${formattedDate} at ${time}`;
  }).join("\n");
}

function getTurfPassTokenHash(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  return crypto.createHash("sha256").update(token).digest("hex");
}

function getTurfPassVerificationProofHash(token, verificationKey) {
  return crypto.createHmac("sha256", verificationKey)
    .update(`pro-fitness-turf-pass:${token}`)
    .digest("hex");
}

function encryptTurfPassVerificationKey(verificationKey) {
  const encryptionKey = crypto.createHash("sha256").update(authSessionSecret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(Buffer.from("pro-fitness-turf-verification-key"));
  const encrypted = Buffer.concat([cipher.update(verificationKey), cipher.final()]);
  return [
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url")
  ].join(".");
}

function decryptTurfPassVerificationKey(encryptedKey) {
  if (typeof encryptedKey !== "string") {
    throw new Error("The stored turf pass verification key is invalid.");
  }
  const parts = encryptedKey.split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
    throw new Error("The stored turf pass verification key is invalid.");
  }
  const [iv, authTag, encrypted] = parts.map((part) => Buffer.from(part, "base64url"));
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("The stored turf pass verification key is invalid.");
  }
  const encryptionKey = crypto.createHash("sha256").update(authSessionSecret).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey, iv);
  decipher.setAAD(Buffer.from("pro-fitness-turf-verification-key"));
  decipher.setAuthTag(authTag);
  const verificationKey = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  if (verificationKey.length !== 32) {
    throw new Error("The stored turf pass verification key is invalid.");
  }
  return verificationKey;
}

function createTurfPassVerificationData(token) {
  const verificationKey = crypto.randomBytes(32);
  return {
    qrVerificationKeyEncrypted: encryptTurfPassVerificationKey(verificationKey),
    qrVerificationProofHash: getTurfPassVerificationProofHash(token, verificationKey)
  };
}

function isTurfPassVerificationValid(token, encryptedKey, storedProofHash) {
  if (typeof storedProofHash !== "string" || !/^[a-f0-9]{64}$/.test(storedProofHash)) {
    return false;
  }
  const verificationKey = decryptTurfPassVerificationKey(encryptedKey);
  const actual = Buffer.from(
    getTurfPassVerificationProofHash(token, verificationKey),
    "hex"
  );
  const expected = Buffer.from(storedProofHash, "hex");
  return crypto.timingSafeEqual(actual, expected);
}

app.post("/api/turf-bookings/confirm", turfCheckoutLimiter, async (req, res) => {
  const validated = validateTurfBooking(req.body);
  if (validated.error) {
    return res.status(400).json({ success: false, message: validated.error });
  }
  try {
    const conflicts = await findBookedTurfSlotConflicts(validated.booking);
    if (conflicts.length) {
      return res.status(409).json({
        success: false,
        message: "One or more selected turf slots have just been booked. Return to the turf page and select available slots."
      });
    }
  } catch (error) {
    console.error("Unable to verify turf slot availability before confirmation:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to verify slot availability right now. Please try again."
    });
  }
  let whatsappConfigured;
  try {
    whatsappConfigured = isTurfBookingWhatsAppConfigured();
  } catch (error) {
    console.error("Turf booking WhatsApp configuration is invalid:", error.message);
    return res.status(503).json({
      success: false,
      message: "Turf pass WhatsApp delivery is not configured correctly."
    });
  }
  if (!isResendConfigured() || !whatsappConfigured) {
    return res.status(503).json({
      success: false,
      message: "Turf pass delivery is not configured. Please contact the gym or try again later."
    });
  }

  const booking = addTurfBookingFees(validated.booking);
  const bookingId = `TF${crypto.randomBytes(15).toString("hex")}`;
  const passToken = crypto.randomBytes(32).toString("hex");
  const qrTokenHash = crypto.createHash("sha256").update(passToken).digest("hex");
  const totalAmount = formatTurfAmount(booking.amountInPaise);
  let qrVerificationData;
  let passExpiresAt;
  let passUrl;
  try {
    qrVerificationData = createTurfPassVerificationData(passToken);
    passExpiresAt = getTurfBookingExpiry(booking.slots, booking.type);
    passUrl = createTurfPassUrl(passToken);
  } catch (error) {
    console.error("Unable to create turf entry pass:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to prepare a turf entry pass right now. Please try again."
    });
  }

  let savedBooking;
  try {
    savedBooking = await TurfBooking.create({
      ...booking,
      selectedSlotTimings: booking.slots.map(({ date, time }) => ({ date, time })),
      bookingId,
      gateway: "manual",
      providerOrderId: bookingId,
      paymentStatus: "not_required",
      bookingStatus: "confirmed",
      qrTokenHash,
      ...qrVerificationData,
      passExpiresAt,
      emailDeliveryStatus: "pending",
      whatsappDeliveryStatus: "pending"
    });
  } catch (error) {
    console.error("Unable to save turf booking:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to confirm this booking right now. Please try again."
    });
  }

  let qrCode;
  try {
    qrCode = await QRCode.toBuffer(passUrl, {
      type: "png",
      errorCorrectionLevel: "H",
      width: 360,
      margin: 2
    });
  } catch (error) {
    console.error("Unable to generate QR for saved turf booking:", error.message);
    try {
      const cancellation = await TurfBooking.updateOne(
        { _id: savedBooking._id, bookingStatus: "confirmed" },
        {
          $set: { bookingStatus: "cancelled" },
          $unset: {
            qrTokenHash: 1,
            qrVerificationKeyEncrypted: 1,
            qrVerificationProofHash: 1,
            passExpiresAt: 1
          }
        }
      );
      if (cancellation.matchedCount !== 1) {
        console.error("Unable to release turf slot after QR generation failed:", {
          bookingId,
          matchedCount: cancellation.matchedCount
        });
      }
    } catch (cancelError) {
      console.error("Unable to release turf slot after QR generation failed:", cancelError.message);
    }
    return res.status(503).json({
      success: false,
      message: "Unable to prepare the entry pass. The booking could not be completed; please try again."
    });
  }

  const slotDetails = formatTurfBookingSlots(booking.slots);
  const emailText = [
    `Hello ${booking.name},`,
    "",
    "Your Pro Fitness turf booking is confirmed.",
    `Booking reference: ${bookingId}`,
    `Booking type: ${booking.type}`,
    ...(booking.eventName ? [`Event / group: ${booking.eventName}`] : []),
    `Participants: ${booking.participants}`,
    "Selected slots:",
    slotDetails,
    "",
    `Slot subtotal: ${formatTurfAmount(booking.subtotalInPaise)}`,
    `Platform charges (1.95%): ${formatTurfAmount(booking.platformFeeInPaise)}`,
    `GST (18%): ${formatTurfAmount(booking.platformFeeGstInPaise)}`,
    `Final amount: ${totalAmount}`,
    "",
    "The online payment gateway is not active yet; this confirmation did not collect payment.",
    "Your entry QR pass is attached and is also available on WhatsApp."
  ].join("\n");

  const [emailResult, whatsappResult] = await Promise.allSettled([
    sendEmail({
      to: booking.email,
      subject: `Your Pro Fitness turf entry pass (${bookingId})`,
      text: emailText,
      attachments: [{
        filename: `pro-fitness-turf-pass-${bookingId}.png`,
        content: qrCode.toString("base64"),
        content_type: "image/png"
      }]
    }),
    sendTurfBookingConfirmation(savedBooking.phone, {
      name: savedBooking.name,
      bookingId: savedBooking.bookingId,
      totalAmount: formatTurfAmount(savedBooking.amountInPaise)
    }, qrCode)
  ]);
  const emailDeliveryStatus = emailResult.status === "fulfilled" ? "sent" : "failed";
  const whatsappDeliveryStatus = whatsappResult.status === "fulfilled" ? "sent" : "failed";
  if (emailResult.status === "rejected") {
    console.error(
      "Turf booking QR email delivery failed:",
      emailResult.reason instanceof Error ? emailResult.reason.message : String(emailResult.reason)
    );
  }
  if (whatsappResult.status === "rejected") {
    const deliveryError = whatsappResult.reason;
    console.error("Turf booking QR WhatsApp delivery failed:", {
      step: deliveryError instanceof Error ? deliveryError.whatsappStep : undefined,
      status: deliveryError instanceof Error ? deliveryError.status : undefined,
      providerCode: deliveryError instanceof Error ? deliveryError.providerCode : undefined,
      providerSubcode: deliveryError instanceof Error ? deliveryError.providerSubcode : undefined,
      providerType: deliveryError instanceof Error ? deliveryError.providerType : undefined,
      providerMessage: deliveryError instanceof Error ? deliveryError.providerMessage : undefined,
      code: deliveryError instanceof Error ? deliveryError.code : undefined
    });
  }

  let deliveryStatusSaved = true;
  try {
    savedBooking.emailDeliveryStatus = emailDeliveryStatus;
    savedBooking.whatsappDeliveryStatus = whatsappDeliveryStatus;
    await savedBooking.save();
  } catch (error) {
    deliveryStatusSaved = false;
    console.error("Unable to save turf pass delivery status:", error.message);
  }

  const allDeliveriesSucceeded =
    emailDeliveryStatus === "sent" && whatsappDeliveryStatus === "sent";
  return res.status(201).json({
    success: true,
    bookingConfirmed: true,
    bookingId,
    subtotalInPaise: booking.subtotalInPaise,
    platformFeeInPaise: booking.platformFeeInPaise,
    platformFeeGstInPaise: booking.platformFeeGstInPaise,
    amountInPaise: booking.amountInPaise,
    qrCodeDataUrl: `data:image/png;base64,${qrCode.toString("base64")}`,
    delivery: {
      email: emailDeliveryStatus,
      whatsapp: whatsappDeliveryStatus,
      statusSaved: deliveryStatusSaved
    },
    message: allDeliveriesSucceeded
      ? "Booking confirmed with no online payment collected. Your QR entry pass was sent by email and WhatsApp."
      : "Booking confirmed with no online payment collected, but one or more pass messages could not be delivered. Keep the QR pass shown here and contact the gym if you did not receive it."
  });
});

app.get("/api/turf-bookings/dashboard", async (req, res) => {
  const date = typeof req.query.date === "string" ? req.query.date : null;
  const month = typeof req.query.month === "string"
    ? req.query.month
    : date?.slice(0, 7);
  const monthMatch = /^(\d{4})-(\d{2})$/.exec(month || "");
  const parsedMonth = monthMatch
    ? new Date(Date.UTC(Number(monthMatch[1]), Number(monthMatch[2]) - 1, 1))
    : null;
  const parsedDate = date ? new Date(`${date}T00:00:00.000Z`) : null;
  if (!parsedMonth || !monthMatch || Number(monthMatch[2]) < 1 ||
      Number(monthMatch[2]) > 12 ||
      (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !parsedDate || parsedDate.toISOString().slice(0, 10) !== date ||
        !date.startsWith(`${month}-`)))) {
    return res.status(400).json({ success: false, message: "Choose a valid calendar month and date." });
  }
  const monthStart = `${month}-01`;
  const monthEnd = new Date(Date.UTC(
    Number(monthMatch[1]),
    Number(monthMatch[2]),
    1
  )).toISOString().slice(0, 10);

  try {
    if (!req.authSession) {
      return res.status(401).json({ success: false, message: "Sign-in is required." });
    }
    await connectToMongoDB();
    const session = req.authSession;
    if (!(await isAuthorizedSession(session))) {
      return res.status(401).json({ success: false, message: "Sign-in is required." });
    }

    const query = {
      $or: [
        { "slots.date": { $gte: monthStart, $lt: monthEnd } },
        { "selectedSlotTimings.date": { $gte: monthStart, $lt: monthEnd } }
      ]
    };
    if (session.role === "user") {
      if (session.email) query.email = session.email.toLowerCase();
      else if (session.phone) query.phone = session.phone;
      else return res.status(401).json({ success: false, message: "Sign-in is required." });
    }

    const records = await TurfBooking.find(query)
      .select("bookingId bookingStatus paymentStatus type name email phone eventName participants slots selectedSlotTimings subtotalInPaise platformFeeInPaise platformFeeGstInPaise amountInPaise notes whatsappConsent checkedInAt checkedInSlots emailDeliveryStatus whatsappDeliveryStatus createdAt")
      .sort({ createdAt: -1 })
      .lean();
    const canVerify = session.role === "admin" ||
      (session.role === "staff" && session.staffRole === "turf-staff");
    const canViewCustomerDetails = session.role === "user" || canVerify;
    const calendar = {};
    const bookings = records.map((booking) => {
      const allSlots = Array.isArray(booking.slots) && booking.slots.length
        ? booking.slots
        : booking.selectedSlotTimings || [];
      const daySlots = allSlots
        .filter((slot) => slot.date >= monthStart && slot.date < monthEnd)
        .map((slot) => ({
          date: slot.date,
          time: slot.time,
          price: slot.price || 0,
          checkedIn: (booking.checkedInSlots || []).some((checkedInSlot) =>
            checkedInSlot.date === slot.date && checkedInSlot.time === slot.time
          ) || Boolean(booking.checkedInAt && !(booking.checkedInSlots || []).length)
        }));
      for (const slot of daySlots) {
        calendar[slot.date] ||= { bookings: 0, confirmed: 0, verifiedSlots: 0 };
        if (booking.bookingStatus === "confirmed") {
          calendar[slot.date].verifiedSlots += Number(slot.checkedIn);
        }
      }
      for (const slotDate of new Set(daySlots.map((slot) => slot.date))) {
        if (["confirmed", "pending_payment"].includes(booking.bookingStatus)) {
          calendar[slotDate].bookings += 1;
        }
        if (booking.bookingStatus === "confirmed") calendar[slotDate].confirmed += 1;
      }
      return {
        bookingId: booking.bookingId,
        status: booking.bookingStatus || "pending_payment",
        paymentStatus: booking.paymentStatus || "payment_pending",
        type: booking.type,
        eventName: booking.eventName || "",
        participants: booking.participants,
        amountInPaise: booking.amountInPaise || 0,
        details: {
          subtotalInPaise: booking.subtotalInPaise || 0,
          platformFeeInPaise: booking.platformFeeInPaise || 0,
          platformFeeGstInPaise: booking.platformFeeGstInPaise || 0,
          emailDeliveryStatus: booking.emailDeliveryStatus || "unknown",
          whatsappDeliveryStatus: booking.whatsappDeliveryStatus || "unknown",
          createdAt: booking.createdAt || null,
          ...(canViewCustomerDetails ? {
            notes: booking.notes || "",
            whatsappConsent: Boolean(booking.whatsappConsent)
          } : {})
        },
        slots: daySlots,
        ...(canViewCustomerDetails ? {
          customer: {
            name: booking.name,
            email: booking.email,
            phone: booking.phone
          }
        } : {})
      };
    });
    const confirmed = bookings.filter((booking) => booking.status === "confirmed");
    return res.json({
      success: true,
      date,
      month,
      calendar,
      role: session.role,
      staffRole: session.staffRole || null,
      permissions: { canVerify, canViewCustomerDetails },
      summary: {
        totalBookings: bookings.length,
        confirmedBookings: confirmed.length,
        verifiedSlots: bookings.reduce((count, booking) =>
          count + booking.slots.filter((slot) => slot.checkedIn).length, 0
        ),
        confirmedAmountInPaise: confirmed.reduce((sum, booking) => sum + booking.amountInPaise, 0)
      },
      bookings
    });
  } catch (error) {
    console.error("Turf booking dashboard load failed:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to load turf bookings right now."
    });
  }
});

app.get("/api/turf-bookings/pass", turfPassLimiter, async (req, res) => {
  const qrTokenHash = getTurfPassTokenHash(req.query.token);
  if (!qrTokenHash) {
    return res.status(400).json({ success: false, message: "A valid entry-pass QR is required." });
  }
  try {
    const booking = await TurfBooking.findOne({ qrTokenHash })
      .select("bookingId bookingStatus type eventName participants slots selectedSlotTimings checkedInAt checkedInSlots passExpiresAt")
      .lean();
    if (!booking || booking.bookingStatus !== "confirmed") {
      return res.status(404).json({ success: false, message: "This turf entry pass is invalid." });
    }

    const passBookingDetails = {
      bookingId: booking.bookingId,
      type: booking.type,
      eventName: booking.eventName,
      participants: booking.participants,
      slots: (booking.slots?.length ? booking.slots : booking.selectedSlotTimings || [])
        .map(({ date, time }) => ({ date, time }))
    };
    const now = new Date();
    const activeSlot = getActiveTurfBookingSlot(booking, now);
    const passExpiresAt = booking.passExpiresAt ||
      getTurfBookingExpiry(booking.slots?.length ? booking.slots : booking.selectedSlotTimings || [], booking.type);
    if (now >= passExpiresAt) {
      return res.status(200).json({
        success: true,
        valid: false,
        status: "expired",
        message: "This entry pass has expired.",
        booking: passBookingDetails
      });
    }
    if (!activeSlot) {
      return res.status(200).json({
        success: true,
        valid: false,
        status: "not_valid_now",
        message: "This pass is valid only during the exact booked slot.",
        booking: passBookingDetails
      });
    }
    const slotAlreadyCheckedIn = (booking.checkedInSlots || []).some((slot) =>
      slot.date === activeSlot.date && slot.time === activeSlot.time
    ) || Boolean(booking.checkedInAt && !(booking.checkedInSlots || []).length);
    if (slotAlreadyCheckedIn) {
      return res.status(200).json({
        success: true,
        valid: false,
        status: "already_used",
        message: "This booked slot has already been verified.",
        booking: passBookingDetails
      });
    }

    return res.json({
      success: true,
      valid: true,
      status: "valid",
      booking: passBookingDetails
    });
  } catch (error) {
    console.error("Turf entry pass validation failed:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to validate this entry pass right now."
    });
  }
});

app.post("/api/staff/turf-bookings/check-in", turfPassLimiter, async (req, res) => {
  const qrTokenHash = getTurfPassTokenHash(req.body?.token);
  if (!qrTokenHash) {
    return res.status(400).json({ success: false, message: "A valid entry-pass QR is required." });
  }
  try {
    const booking = await TurfBooking.findOne({ qrTokenHash })
      .select("bookingId bookingStatus type slots selectedSlotTimings checkedInAt checkedInSlots passExpiresAt qrVerificationKeyEncrypted qrVerificationProofHash")
      .lean();
    if (!booking) {
      return res.status(404).json({ success: false, message: "This turf entry pass is invalid." });
    }
    const hasEncryptedVerificationKey = Boolean(booking.qrVerificationKeyEncrypted);
    const hasVerificationProof = Boolean(booking.qrVerificationProofHash);
    if (hasEncryptedVerificationKey !== hasVerificationProof ||
        (hasEncryptedVerificationKey && !isTurfPassVerificationValid(
          req.body.token,
          booking.qrVerificationKeyEncrypted,
          booking.qrVerificationProofHash
        ))) {
      return res.status(404).json({ success: false, message: "This turf entry pass is invalid." });
    }
    if (booking.bookingStatus !== "confirmed") {
      return res.status(409).json({ success: false, message: "This booking is not confirmed." });
    }

    const now = new Date();
    const slots = Array.isArray(booking.slots) && booking.slots.length
      ? booking.slots
      : booking.selectedSlotTimings || [];
    const passExpiresAt = booking.passExpiresAt || getTurfBookingExpiry(slots, booking.type);
    if (now >= passExpiresAt) {
      return res.status(410).json({ success: false, message: "This entry pass has expired." });
    }
    const activeSlot = getActiveTurfBookingSlot(booking, now);
    if (!activeSlot) {
      return res.status(409).json({
        success: false,
        message: "This pass can only be verified starting 15 minutes before the booked slot."
      });
    }

    const alreadyCheckedIn = (booking.checkedInSlots || []).some((slot) =>
      slot.date === activeSlot.date && slot.time === activeSlot.time
    );
    if (alreadyCheckedIn || (booking.checkedInAt && !(booking.checkedInSlots || []).length)) {
      return res.status(409).json({
        success: false,
        message: "This booked slot has already been verified."
      });
    }

    const verifiedAt = new Date();
    const activeSlotWindow = getTurfSlotWindow(
      activeSlot.date,
      booking.type,
      activeSlot.time
    );
    if (!activeSlotWindow || verifiedAt >= activeSlotWindow.endAt || verifiedAt >= passExpiresAt) {
      return res.status(410).json({ success: false, message: "This entry pass has expired." });
    }
    const updateFilter = {
      _id: booking._id,
      qrTokenHash,
      qrVerificationKeyEncrypted: booking.qrVerificationKeyEncrypted
        ? booking.qrVerificationKeyEncrypted
        : { $exists: false },
      qrVerificationProofHash: booking.qrVerificationProofHash
        ? booking.qrVerificationProofHash
        : { $exists: false },
      bookingStatus: "confirmed",
      checkedInSlots: {
        $not: { $elemMatch: { date: activeSlot.date, time: activeSlot.time } }
      }
    };
    if (booking.passExpiresAt) updateFilter.passExpiresAt = { $gt: verifiedAt };
    const checkedInBooking = await TurfBooking.findOneAndUpdate(
      updateFilter,
      {
        $push: {
          checkedInSlots: {
            date: activeSlot.date,
            time: activeSlot.time,
            checkedInAt: verifiedAt,
            verifiedBy: req.authSession.email || ""
          }
        },
        $set: { checkedInAt: verifiedAt }
      },
      { new: true }
    ).select("bookingId");
    if (!checkedInBooking) {
      return res.status(409).json({
        success: false,
        message: "This booked slot has already been verified."
      });
    }
    return res.json({
      success: true,
      checkedIn: true,
      bookingId: checkedInBooking.bookingId,
      date: activeSlot.date,
      time: activeSlot.time,
      message: "Entry verified for this booked slot."
    });
  } catch (error) {
    console.error("Turf entry check-in failed:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to record entry right now."
    });
  }
});

app.post("/api/turf-bookings/checkout", turfCheckoutLimiter, async (req, res) => {
  if (process.env.ONLINE_TURF_PAYMENTS_ENABLED !== "true") {
    return res.status(410).json({
      success: false,
      message: "Online turf payments are temporarily disabled. Use the booking confirmation flow."
    });
  }
  const { gateway } = req.body || {};
  if (!["cashfree", "razorpay"].includes(gateway)) {
    return res.status(400).json({ success: false, message: "Choose Cashfree or Razorpay." });
  }
  if ((gateway === "cashfree" && !isCashfreeConfigured()) ||
      (gateway === "razorpay" && !isRazorpayConfigured())) {
    return res.status(503).json({
      success: false,
      message: `${gateway === "cashfree" ? "Cashfree" : "Razorpay"} is not configured yet. Please choose another payment method or contact the gym.`
    });
  }

  const validated = validateTurfBooking(req.body);
  if (validated.error) {
    return res.status(400).json({ success: false, message: validated.error });
  }
  try {
    const conflicts = await findBookedTurfSlotConflicts(validated.booking);
    if (conflicts.length) {
      return res.status(409).json({
        success: false,
        message: "One or more selected turf slots have just been booked. Return to the turf page and select available slots."
      });
    }
  } catch (error) {
    console.error("Unable to verify turf slot availability before checkout:", error.message);
    return res.status(503).json({
      success: false,
      message: "Unable to verify slot availability right now. Please try again."
    });
  }
  const booking = addTurfBookingFees(validated.booking);
  const bookingId = `TF${crypto.randomBytes(15).toString("hex")}`;
  const amountInRupees = booking.amountInPaise / 100;

  try {
    let providerOrderId;
    let paymentSessionId;
    if (gateway === "cashfree") {
      const response = await fetch(`${cashfreeApiBaseUrl()}/orders`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-version": "2023-08-01",
          "x-client-id": process.env.CASHFREE_APP_ID,
          "x-client-secret": process.env.CASHFREE_SECRET_KEY,
          "x-idempotency-key": crypto.randomUUID(),
          "x-request-id": crypto.randomUUID()
        },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          order_id: bookingId,
          order_amount: amountInRupees,
          order_currency: "INR",
          customer_details: {
            customer_id: bookingId,
            customer_name: booking.name,
            customer_email: booking.email,
            customer_phone: booking.phone.slice(3)
          },
          order_meta: { return_url: createTurfReturnUrl(bookingId, gateway) }
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.payment_session_id !== "string") {
        console.error("Cashfree order creation failed:", { status: response.status });
        return res.status(502).json({
          success: false,
          message: "Cashfree could not start checkout. Please try again or choose another gateway."
        });
      }
      providerOrderId = result.order_id || bookingId;
      paymentSessionId = result.payment_session_id;
    } else {
      const authorization = Buffer.from(
        `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`
      ).toString("base64");
      const response = await fetch("https://api.razorpay.com/v1/orders", {
        method: "POST",
        headers: {
          authorization: `Basic ${authorization}`,
          "content-type": "application/json"
        },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          amount: booking.amountInPaise,
          currency: "INR",
          receipt: bookingId,
          notes: { booking_reference: bookingId, booking_type: booking.type }
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.id !== "string") {
        console.error("Razorpay order creation failed:", { status: response.status });
        return res.status(502).json({
          success: false,
          message: "Razorpay could not start checkout. Please try again or choose another gateway."
        });
      }
      providerOrderId = result.id;
    }

    await TurfBooking.create({
      ...booking,
      selectedSlotTimings: booking.slots.map(({ date, time }) => ({ date, time })),
      bookingId,
      gateway,
      providerOrderId,
      paymentStatus: "payment_pending",
      bookingStatus: "pending_payment"
    });

    return res.status(201).json({
      success: true,
      bookingId,
      gateway,
      providerOrderId,
      amountInPaise: booking.amountInPaise,
      ...(gateway === "cashfree"
        ? {
            paymentSessionId,
            environment: process.env.CASHFREE_ENV === "production" ? "production" : "sandbox"
          }
        : { keyId: process.env.RAZORPAY_KEY_ID })
    });
  } catch (error) {
    console.error("Turf checkout order creation failed:", error.message);
    return res.status(502).json({
      success: false,
      message: "Unable to prepare secure checkout right now. Please try again."
    });
  }
});

app.post("/api/turf-bookings/verify", turfCheckoutLimiter, async (req, res) => {
  if (process.env.ONLINE_TURF_PAYMENTS_ENABLED !== "true") {
    return res.status(410).json({
      success: false,
      message: "Online turf payments are temporarily disabled."
    });
  }
  const { bookingId, gateway } = req.body || {};
  if (typeof bookingId !== "string" || !/^TF[a-f0-9]{30}$/.test(bookingId) ||
      !["cashfree", "razorpay"].includes(gateway)) {
    return res.status(400).json({ success: false, message: "A valid booking payment reference is required." });
  }

  try {
    const booking = await TurfBooking.findOne({ bookingId, gateway });
    if (!booking) {
      return res.status(404).json({ success: false, message: "Booking payment reference was not found." });
    }
    if (booking.paymentStatus === "paid") {
      return res.json({ success: true, paid: true, status: "paid", bookingId });
    }

    let paid = false;
    let paymentId = "";
    if (gateway === "cashfree") {
      if (!isCashfreeConfigured()) {
        return res.status(503).json({ success: false, message: "Cashfree payment verification is not configured." });
      }
      const response = await fetch(
        `${cashfreeApiBaseUrl()}/orders/${encodeURIComponent(booking.providerOrderId)}`,
        {
          headers: {
            "x-api-version": "2023-08-01",
            "x-client-id": process.env.CASHFREE_APP_ID,
            "x-client-secret": process.env.CASHFREE_SECRET_KEY
          },
          signal: AbortSignal.timeout(15000)
        }
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        console.error("Cashfree payment verification failed:", { status: response.status });
        return res.status(502).json({ success: false, message: "Unable to verify Cashfree payment right now." });
      }
      if (result.order_status === "PAID" &&
          (result.order_currency !== "INR" ||
           Math.round(Number(result.order_amount) * 100) !== booking.amountInPaise)) {
        console.error("Cashfree paid order does not match stored turf booking:", booking.bookingId);
        return res.status(409).json({
          success: false,
          message: "Cashfree payment details do not match this booking. Please contact the gym."
        });
      }
      paid = result.order_status === "PAID";
    } else {
      const {
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature
      } = req.body || {};
      if (!isRazorpayConfigured()) {
        return res.status(503).json({ success: false, message: "Razorpay payment verification is not configured." });
      }
      if (razorpayOrderId !== booking.providerOrderId ||
          typeof razorpayPaymentId !== "string" || !/^pay_[A-Za-z0-9]+$/.test(razorpayPaymentId) ||
          typeof razorpaySignature !== "string" || !/^[a-f0-9]{64}$/i.test(razorpaySignature)) {
        return res.status(400).json({ success: false, message: "Razorpay payment details are invalid." });
      }
      const expectedSignature = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
        .update(`${booking.providerOrderId}|${razorpayPaymentId}`)
        .digest("hex");
      const receivedSignatureBytes = Buffer.from(razorpaySignature, "hex");
      const expectedSignatureBytes = Buffer.from(expectedSignature, "hex");
      if (receivedSignatureBytes.length !== expectedSignatureBytes.length ||
          !crypto.timingSafeEqual(receivedSignatureBytes, expectedSignatureBytes)) {
        return res.status(400).json({ success: false, message: "Razorpay payment signature could not be verified." });
      }

      const authorization = Buffer.from(
        `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`
      ).toString("base64");
      const response = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}`,
        {
          headers: { authorization: `Basic ${authorization}` },
          signal: AbortSignal.timeout(15000)
        }
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        console.error("Razorpay payment lookup failed:", { status: response.status });
        return res.status(502).json({ success: false, message: "Unable to verify Razorpay payment right now." });
      }
      if (result.order_id !== booking.providerOrderId ||
          result.amount !== booking.amountInPaise ||
          result.currency !== "INR") {
        return res.status(400).json({ success: false, message: "Razorpay payment does not match this booking." });
      }
      paid = result.status === "captured";
      paymentId = razorpayPaymentId;
      if (result.status === "failed") booking.paymentStatus = "payment_failed";
    }

    if (paid) {
      booking.paymentStatus = "paid";
      booking.bookingStatus = "confirmed";
      booking.paymentId = paymentId;
      await booking.save();
    } else if (booking.paymentStatus !== "payment_failed") {
      await booking.save();
    }
    return res.json({
      success: true,
      paid,
      status: booking.paymentStatus,
      bookingId
    });
  } catch (error) {
    console.error("Turf payment verification failed:", error.message);
    return res.status(502).json({
      success: false,
      message: "Unable to verify payment right now. Please try again shortly."
    });
  }
});

// ===== API Endpoint for Contact Form =====
function formatContactEnquiryEmail(enquiry) {
  if (enquiry.fitnessGoal === "Individual turf booking") return enquiry.message;
  return [
    "A new contact form submission was received.",
    "",
    `Name: ${enquiry.name}`,
    `Phone: ${enquiry.phone}`,
    `Gender: ${enquiry.gender || "Not provided"}`,
    `Age: ${enquiry.age ?? "Not provided"}`,
    `Fitness goal: ${enquiry.fitnessGoal}`,
    ...(enquiry.membershipPlan ? [`Selected membership plan: ${enquiry.membershipPlan}`] : []),
    `Message: ${enquiry.message || "Not provided"}`
  ].join("\n");
}

app.post("/api/contact", contactSubmissionLimiter, async (req, res) => {
  const { name, phone, gender = "", age = null, fitnessGoal, message = "", membershipPlan = "" } = req.body || {};
  if (typeof name !== "string" || !name.trim() || name.trim().length > 120 ||
      typeof phone !== "string" || !phone.trim() || phone.trim().length > 40 ||
      typeof gender !== "string" || gender.length > 40 ||
      (age !== null && (!Number.isInteger(age) || age < 1 || age > 120)) ||
      typeof fitnessGoal !== "string" || !fitnessGoal.trim() || fitnessGoal.length > 100 ||
      typeof message !== "string" || message.length > 2000 ||
      typeof membershipPlan !== "string" || membershipPlan.length > 100) {
    return res.status(400).json({
      success: false,
      message: "Please check your contact details and try again."
    });
  }

  const enquiry = {
    name: name.trim(),
    phone: phone.trim(),
    gender: gender.trim(),
    age,
    fitnessGoal: fitnessGoal.trim(),
    message: message.trim(),
    membershipPlan: membershipPlan.trim()
  };

  try {
    await connectToMongoDB();
    await new Enquiry(enquiry).save();
  } catch (error) {
    console.error("Failed to save contact form enquiry:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to submit your enquiry right now. Please try again later."
    });
  }

  const contactEmail = getContactEmail();
  if (!isResendConfigured() || !contactEmail) {
    return res.status(503).json({
      success: false,
      saved: true,
      message: "Your enquiry was saved, but Resend email is not configured. Please call the gym to confirm."
    });
  }

  const isIndividualTurfBooking = enquiry.fitnessGoal === "Individual turf booking";
  const emailText = formatContactEnquiryEmail(enquiry);
  try {
    await sendEmail({
      to: contactEmail,
      subject: isIndividualTurfBooking
        ? `Individual turf booking request from ${enquiry.name}`
        : `New gym enquiry from ${enquiry.name}`,
      text: emailText
    });

    res.json({
      success: true,
      message: "Thank you! Your enquiry was sent successfully. We'll contact you soon."
    });
  } catch (error) {
    console.error("Contact form email delivery failed:", error.message);
    res.status(502).json({
      success: false,
      saved: true,
      message: "Your enquiry was saved, but the email could not be sent. Please call the gym to confirm."
    });
  }
});

app.post("/api/faq/search", faqSearchLimiter, async (req, res) => {
  const question = req.body?.question;
  if (typeof question !== "string" || !question.trim() || question.trim().length > 250) {
    return res.status(400).json({
      success: false,
      message: "Enter a question of 250 characters or fewer."
    });
  }

  const trimmedQuestion = question.trim();
  const normalizedQuestion = ProFitnessFAQ.normalizeQuestion(trimmedQuestion);
  if (!normalizedQuestion) {
    return res.status(400).json({
      success: false,
      message: "Enter a question using letters or numbers."
    });
  }

  if (Enquiry.db.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: "FAQ search is temporarily unavailable. Please try again later."
    });
  }

  try {
    const query = { recordType: "faq", normalizedQuestion };
    const existing = await Enquiry.findOne(query).lean();
    if (existing?.answer?.trim()) {
      return res.json({ success: true, answer: existing.answer, source: "database" });
    }

    const faqEntry = ProFitnessFAQ.findEntry(trimmedQuestion);
    const answer = faqEntry?.answer || "";
    const savedQuestion = await Enquiry.findOneAndUpdate(
      query,
      {
        $set: { answer },
        $setOnInsert: {
          recordType: "faq",
          question: trimmedQuestion,
          normalizedQuestion
        }
      },
      { new: true, upsert: true, runValidators: true }
    ).lean();

    res.json({
      success: true,
      answer: savedQuestion.answer || null,
      source: savedQuestion.answer ? (faqEntry ? "faq" : "database") : "none"
    });
  } catch (error) {
    console.error("FAQ search failed:", error.message);
    res.status(500).json({
      success: false,
      message: "Unable to search FAQs right now. Please try again later."
    });
  }
});

// ===== API Endpoints for User Management =====

app.get("/api/admin/session", (req, res) => {
  res.json({
    success: true,
    email: req.authSession?.email?.toLowerCase() || null,
    canAccessGoogleSheets: Boolean(req.authSession?.email)
  });
});

app.get("/api/admin/staff", async (req, res) => {
  try {
    const staff = await StaffAllowlist.find({})
      .select("name email phone enabled")
      .sort({ name: 1, email: 1, phone: 1 })
      .lean();
    res.json({
      success: true,
      staff: staff.map((member) => ({
        id: String(member._id),
        name: member.name || "",
        email: member.email || "",
        phone: member.phone || "",
        enabled: member.enabled !== false
      }))
    });
  } catch (error) {
    console.error("Unable to list staff allowlist entries:", error.message);
    res.status(500).json({ success: false, message: "Unable to load staff right now." });
  }
});

app.get("/api/admin/staff/:id", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: "Invalid staff record." });
  }
  try {
    const member = await StaffAllowlist.findById(req.params.id)
      .select("name email phone enabled")
      .lean();
    if (!member) {
      return res.status(404).json({ success: false, message: "Staff record was not found." });
    }
    res.json({
      success: true,
      staff: {
        id: String(member._id),
        name: member.name || "",
        email: member.email || "",
        phone: member.phone || "",
        enabled: member.enabled !== false
      }
    });
  } catch (error) {
    console.error("Unable to load staff profile:", error.message);
    res.status(500).json({ success: false, message: "Unable to load this staff profile." });
  }
});

app.post("/api/admin/staff", async (req, res) => {
  const { name, email, phone } = req.body || {};
  const normalizedName = typeof name === "string" ? name.trim() : "";
  const emailProvided = email !== undefined && email !== null && email !== "";
  const phoneProvided = phone !== undefined && phone !== null && phone !== "";
  if ((emailProvided && typeof email !== "string") ||
      (phoneProvided && typeof phone !== "string")) {
    return res.status(400).json({ success: false, message: "Enter valid staff contact details." });
  }
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const normalizedPhone = typeof phone === "string" && phone.trim()
    ? normalizeIndianMobile(phone)
    : null;

  if (!normalizedName || normalizedName.length > 80) {
    return res.status(400).json({ success: false, message: "Enter a staff name of 1 to 80 characters." });
  }
  if (normalizedEmail && (normalizedEmail.length > 120 || !isValidEmail(normalizedEmail))) {
    return res.status(400).json({ success: false, message: "Enter a valid staff email address." });
  }
  if (phoneProvided && !normalizedPhone) {
    return res.status(400).json({ success: false, message: "Enter a valid Indian mobile number." });
  }
  if (!normalizedEmail && !normalizedPhone) {
    return res.status(400).json({ success: false, message: "Enter an email address, a phone number, or both." });
  }

  try {
    const staffMember = await StaffAllowlist.create({
      name: normalizedName,
      ...(normalizedEmail ? { email: normalizedEmail } : {}),
      ...(normalizedPhone ? { phone: normalizedPhone } : {}),
      enabled: true
    });
    res.status(201).json({
      success: true,
      staff: {
        id: String(staffMember._id),
        name: staffMember.name,
        email: staffMember.email || "",
        phone: staffMember.phone || "",
        enabled: true
      }
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "That staff email or phone is already listed." });
    }
    if (error.name === "ValidationError") {
      return res.status(400).json({ success: false, message: "Enter valid staff details." });
    }
    console.error("Unable to add staff allowlist entry:", error.message);
    res.status(500).json({ success: false, message: "Unable to add staff right now." });
  }
});

app.delete("/api/admin/staff/:id", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, message: "Invalid staff record." });
  }
  try {
    const removed = await StaffAllowlist.findByIdAndDelete(req.params.id);
    if (!removed) {
      return res.status(404).json({ success: false, message: "Staff record was not found." });
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Unable to delete staff allowlist entry:", error.message);
    res.status(500).json({ success: false, message: "Unable to remove staff right now." });
  }
});

app.get("/api/admin/datasets", async (req, res) => {
  try {
    const database = mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true });
    const datasets = await getAdminDatasetCollections();
    const collections = await Promise.all(datasets.map(async ({ name, label }) => {
      const collection = database.collection(name);
      const [count, fields] = await Promise.all([
        collection.countDocuments(),
        getAdminDatasetFields(collection, name)
      ]);
      return {
        name,
        label,
        count,
        fields
      };
    }));

    res.json({ success: true, database: ADMIN_DATA_DATABASE_NAME, collections });
  } catch (error) {
    console.error("Error listing admin datasets:", error.message);
    res.status(500).json({
      success: false,
      message: "Unable to load the gym member collections."
    });
  }
});

app.get("/api/admin/datasets/:collection", async (req, res) => {
  let selected;
  try {
    selected = await getAdminDataset(req.params.collection);
  } catch (error) {
    console.error("Error verifying admin dataset:", error.message);
    return res.status(500).json({ success: false, message: "Unable to verify this dataset." });
  }
  if (!selected) {
    return res.status(404).json({ success: false, message: "Dataset not found." });
  }

  const page = Number(req.query.page || 1);
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  if (!Number.isSafeInteger(page) || page < 1 || search.length > 100) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid page and a search term no longer than 100 characters."
    });
  }

  const pageSize = 50;
  try {
    const database = mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true });
    const collection = database.collection(selected.name);
    const fields = await getAdminDatasetFields(collection, selected.name);
    const filter = search && fields.length > 0
      ? {
          $or: fields.map((field) => ({
            [field]: { $regex: escapeRegex(search), $options: "i" }
          }))
        }
      : {};
    const total = await collection.countDocuments(filter);
    const totalPages = Math.ceil(total / pageSize);
    if (page > Math.max(totalPages, 1)) {
      return res.status(400).json({
        success: false,
        message: "The requested page is outside this dataset."
      });
    }

    const records = await collection.find(filter)
      .sort({ _id: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .toArray();
    const rows = records.map(({ _id, ...values }) => ({
      id: String(_id),
      values
    }));
    res.json({
      success: true,
      collection: selected.name,
      label: selected.label,
      fields,
      rows,
      page,
      pageSize,
      total,
      totalPages
    });
  } catch (error) {
    console.error(`Error loading admin dataset ${selected.name}:`, error.message);
    res.status(500).json({
      success: false,
      message: "Unable to load this dataset. Please try again."
    });
  }
});

app.put("/api/admin/datasets/:collection", async (req, res) => {
  let selected;
  try {
    selected = await getAdminDataset(req.params.collection);
  } catch (error) {
    console.error("Error verifying admin dataset:", error.message);
    return res.status(500).json({ success: false, message: "Unable to verify this dataset." });
  }
  if (!selected) {
    return res.status(404).json({ success: false, message: "Dataset not found." });
  }

  const updates = req.body && req.body.updates;
  if (!Array.isArray(updates) || updates.length === 0 || updates.length > 50) {
    return res.status(400).json({
      success: false,
      message: "Save between 1 and 50 edited records at a time."
    });
  }

  try {
    const database = mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true });
    const collection = database.collection(selected.name);
    const operations = [];

    for (const update of updates) {
      if (!update || typeof update.id !== "string" ||
          !update.fields || typeof update.fields !== "object" || Array.isArray(update.fields)) {
        return res.status(400).json({
          success: false,
          message: "Each update must include a record ID and edited fields."
        });
      }

      const id = mongoose.Types.ObjectId.isValid(update.id)
        ? new mongoose.Types.ObjectId(update.id)
        : update.id;
      const current = await collection.findOne({ _id: id });
      if (!current) {
        return res.status(404).json({
          success: false,
          message: "A record no longer exists. Refresh the table and try again."
        });
      }

      const fields = Object.keys(update.fields);
      if (fields.length === 0 || fields.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Each record must include between 1 and 100 edited fields."
        });
      }

      const set = {};
      for (const field of fields) {
        const value = update.fields[field];
        if (field === "_id" || field.includes(".") || field.startsWith("$") ||
            !Object.prototype.hasOwnProperty.call(current, field) ||
            typeof value !== "string" || value.length > 10000) {
          return res.status(400).json({
            success: false,
            message: "An edited field is invalid or cannot be changed."
          });
        }

        const previousValue = current[field];
        if (typeof previousValue === "number") {
          if (value.trim() === "") {
            set[field] = null;
          } else if (Number.isFinite(Number(value))) {
            set[field] = Number(value);
          } else {
            return res.status(400).json({
              success: false,
              message: `Enter a valid number for "${field}".`
            });
          }
        } else if (typeof previousValue === "boolean") {
          if (!["true", "false"].includes(value.toLowerCase())) {
            return res.status(400).json({
              success: false,
              message: `Enter true or false for "${field}".`
            });
          }
          set[field] = value.toLowerCase() === "true";
        } else if (previousValue instanceof Date) {
          const date = new Date(value);
          if (Number.isNaN(date.getTime())) {
            return res.status(400).json({
              success: false,
              message: `Enter a valid date for "${field}".`
            });
          }
          set[field] = date;
        } else if (previousValue && typeof previousValue === "object") {
          try {
            set[field] = JSON.parse(value);
          } catch {
            return res.status(400).json({
              success: false,
              message: `Enter valid JSON for "${field}".`
            });
          }
        } else {
          set[field] = value;
        }
      }

      operations.push({
        updateOne: {
          filter: { _id: id },
          update: { $set: set }
        }
      });
    }

    const result = await collection.bulkWrite(operations, { ordered: true });
    res.json({
      success: true,
      modified: result.modifiedCount,
      matched: result.matchedCount
    });
  } catch (error) {
    console.error(`Error saving admin dataset ${selected.name}:`, error.message);
    res.status(500).json({
      success: false,
      message: "Unable to save these changes. Please refresh and try again."
    });
  }
});

app.post("/api/admin/datasets/:collection/records", async (req, res) => {
  let selected;
  try {
    selected = await getAdminDataset(req.params.collection);
  } catch (error) {
    console.error("Error verifying admin dataset:", error.message);
    return res.status(500).json({ success: false, message: "Unable to verify this dataset." });
  }
  if (!selected) {
    return res.status(404).json({ success: false, message: "Dataset not found." });
  }

  const values = req.body && req.body.values;
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    return res.status(400).json({ success: false, message: "Provide values for the new record." });
  }

  try {
    const database = mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true });
    const collection = database.collection(selected.name);
    const fields = await getAdminDatasetFields(collection, selected.name);
    const record = {};
    for (const [field, value] of Object.entries(values)) {
      if (!fields.includes(field) || typeof value !== "string" || value.length > 10000) {
        return res.status(400).json({
          success: false,
          message: "The new record contains an invalid field or value."
        });
      }
      record[field] = value;
    }
    if (Object.keys(record).length === 0) {
      return res.status(400).json({ success: false, message: "The new record must contain fields." });
    }

    const result = await collection.insertOne(record);
    const total = await collection.countDocuments();
    res.status(201).json({ success: true, id: String(result.insertedId), total });
  } catch (error) {
    console.error(`Error adding row to admin dataset ${selected.name}:`, error.message);
    res.status(500).json({ success: false, message: "Unable to add a row to this collection." });
  }
});

app.delete("/api/admin/datasets/:collection/records/:id", async (req, res) => {
  let selected;
  try {
    selected = await getAdminDataset(req.params.collection);
  } catch (error) {
    console.error("Error verifying admin dataset:", error.message);
    return res.status(500).json({ success: false, message: "Unable to verify this dataset." });
  }
  if (!selected) {
    return res.status(404).json({ success: false, message: "Dataset not found." });
  }

  try {
    const database = mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true });
    const collection = database.collection(selected.name);
    const id = mongoose.Types.ObjectId.isValid(req.params.id)
      ? new mongoose.Types.ObjectId(req.params.id)
      : req.params.id;
    const result = await collection.deleteOne({ _id: id });
    if (result.deletedCount !== 1) {
      return res.status(404).json({ success: false, message: "Record not found." });
    }

    res.json({ success: true, total: await collection.countDocuments() });
  } catch (error) {
    console.error(`Error deleting row from admin dataset ${selected.name}:`, error.message);
    res.status(500).json({ success: false, message: "Unable to delete this row." });
  }
});

app.post("/api/admin/datasets/:collection/columns", async (req, res) => {
  let selected;
  try {
    selected = await getAdminDataset(req.params.collection);
  } catch (error) {
    console.error("Error verifying admin dataset:", error.message);
    return res.status(500).json({ success: false, message: "Unable to verify this dataset." });
  }
  if (!selected) {
    return res.status(404).json({ success: false, message: "Dataset not found." });
  }

  const { action, field } = req.body || {};
  if (!["add", "delete"].includes(action) || typeof field !== "string" ||
      field.trim() !== field || field.length === 0 || field.length > 100 ||
      field === "_id" || field.includes(".") || field.includes("$") ||
      ["__proto__", "prototype", "constructor"].includes(field)) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid column name and action."
    });
  }

  try {
    const database = mongoose.connection.useDb(ADMIN_DATA_DATABASE_NAME, { useCache: true });
    const collection = database.collection(selected.name);
    const fields = await getAdminDatasetFields(collection, selected.name);
    if (action === "add" && fields.includes(field)) {
      return res.status(409).json({ success: false, message: "That column already exists." });
    }
    if (action === "delete" && !fields.includes(field)) {
      return res.status(404).json({ success: false, message: "That column does not exist." });
    }

    const update = action === "add"
      ? await collection.updateMany({ [field]: { $exists: false } }, { $set: { [field]: "" } })
      : await collection.updateMany({ [field]: { $exists: true } }, { $unset: { [field]: "" } });
    res.json({
      success: true,
      action,
      field,
      modified: update.modifiedCount,
      total: await collection.countDocuments()
    });
  } catch (error) {
    console.error(`Error ${action}ing column ${field} in ${selected.name}:`, error.message);
    res.status(500).json({
      success: false,
      message: "Unable to update this collection column."
    });
  }
});

// Get all users
app.get("/api/users", async (req, res) => {
  try {
    const users = await User.find({}).sort({ createdAt: -1 });
    res.json({
      success: true,
      users: users
    });
  } catch (error) {
    console.error("❌ Error fetching users:", error);
    res.status(500).json({
      success: false,
      message: "❌ Failed to fetch users.",
      error: error.message
    });
  }
});

// Bulk update/create users
app.post("/api/users/bulk-update", async (req, res) => {
  try {
    const { updates, creates } = req.body;
    let updatedCount = 0;
    let createdCount = 0;

    // Update existing users
    if (updates && updates.length > 0) {
      for (const userData of updates) {
        const { _id, ...updateData } = userData;
        updateData.updatedAt = new Date();
        
        // Convert joinDate string to Date if provided
        if (updateData.joinDate && typeof updateData.joinDate === 'string') {
          updateData.joinDate = new Date(updateData.joinDate);
        }
        
        await User.findByIdAndUpdate(_id, updateData, { new: true });
        updatedCount++;
      }
    }

    // Create new users
    if (creates && creates.length > 0) {
      for (const userData of creates) {
        // Convert joinDate string to Date if provided
        if (userData.joinDate && typeof userData.joinDate === 'string') {
          userData.joinDate = new Date(userData.joinDate);
        }
        
        const newUser = new User(userData);
        await newUser.save();
        createdCount++;
      }
    }

    console.log(`✅ Bulk update completed: ${updatedCount} updated, ${createdCount} created`);

    res.json({
      success: true,
      updated: updatedCount,
      created: createdCount,
      message: `Successfully updated ${updatedCount} users and created ${createdCount} new users.`
    });
  } catch (error) {
    console.error("❌ Error in bulk update:", error);
    res.status(500).json({
      success: false,
      message: "❌ Failed to update users.",
      error: error.message
    });
  }
});

// Delete user
app.delete("/api/users/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await User.findByIdAndDelete(id);
    res.json({
      success: true,
      message: "User deleted successfully."
    });
  } catch (error) {
    console.error("❌ Error deleting user:", error);
    res.status(500).json({
      success: false,
      message: "❌ Failed to delete user.",
      error: error.message
    });
  }
});

if (!hasFrontend) {
  app.use((req, res) => {
    res.status(404).json({ success: false, message: "Not found." });
  });
}

// ===== Start Server =====
if (require.main === module) {
  connectToMongoDB().catch((error) => {
    console.error("❌ MongoDB Connection Error:", error.message);
  });
  app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });
}

module.exports = {
  app,
  connectToMongoDB,
  createTurfPassVerificationData,
  formatContactEnquiryEmail,
  getActiveTurfBookingSlot,
  getStaffEmailCollectionName,
  getTurfSlotPrice,
  getTurfSlotWindow,
  getTurfSlotAvailability,
  getTurfBookingDateQuery,
  hasTurfVerifierRole,
  isTurfPassVerificationValid,
  TURF_SLOT_PRICES,
  turfSlotsOverlap
};