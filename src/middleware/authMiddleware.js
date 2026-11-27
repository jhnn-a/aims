const admin = require("firebase-admin");
const { isProfileActive, normalizeRole } = require("../services/profile-utils");

const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  let authStage = "token_verification";

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Authentication required.",
      code: "AUTH_REQUIRED"
    });
  }

  try {
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      return res.status(401).json({
        error: "Authentication required.",
        code: "AUTH_REQUIRED",
      });
    }

    const decodedToken = await admin.auth().verifyIdToken(token, true);
    authStage = "loading_auth_account_and_profile";
    const [userRecord, profileSnapshot] = await Promise.all([
      admin.auth().getUser(decodedToken.uid),
      admin.firestore().collection("users").doc(decodedToken.uid).get(),
    ]);

    if (!profileSnapshot.exists) {
      return res.status(403).json({
        error: "No application profile is linked to this account.",
        code: "PROFILE_NOT_FOUND",
      });
    }

    const profile = profileSnapshot.data();
    if (profile.uid !== decodedToken.uid) {
      return res.status(403).json({
        error: "The application profile does not match this account.",
        code: "PROFILE_UID_MISMATCH",
      });
    }

    if (userRecord.disabled || !isProfileActive(profile)) {
      return res.status(403).json({
        error: "This account is not active.",
        code: "ACCOUNT_DISABLED"
      });
    }

    if (!userRecord.emailVerified) {
      return res.status(403).json({
        error: "Verify your email address before continuing.",
        code: "EMAIL_NOT_VERIFIED",
      });
    }

    req.user = {
      uid: decodedToken.uid,
      email: userRecord.email || decodedToken.email || "",
      emailVerified: userRecord.emailVerified,
    };
    req.profile = profile;
    next();
  } catch (error) {
    const isTokenError =
      typeof error.code === "string" && error.code.startsWith("auth/");
    if (!isTokenError) {
      const errorCode =
        typeof error.code === "string" ? error.code : "UNKNOWN_ERROR";
      if (process.env.NODE_ENV !== "production") {
        const errorName =
          typeof error.name === "string" ? error.name : "Error";
        const errorMessage =
          typeof error.message === "string"
            ? error.message
                .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
                .replace(
                  /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
                  "[REDACTED_TOKEN]"
                )
                .replace(/\bAIza[A-Za-z0-9_-]{35}\b/g, "[REDACTED_API_KEY]")
                .slice(0, 300)
            : "No error message";
        console.error(
          `[AUTH_ERROR] ${authStage} failed (${errorCode}, ${errorName}): ${errorMessage}`
        );
      } else {
        console.error(`[AUTH_ERROR] ${authStage} failed (${errorCode}).`);
      }
    }
    return res.status(isTokenError ? 401 : 503).json({
      error: isTokenError
        ? "Your session is invalid or expired. Please sign in again."
        : "Authentication is temporarily unavailable.",
      code: isTokenError ? "INVALID_TOKEN" : "AUTH_SERVICE_UNAVAILABLE",
    });
  }
};

const adminMiddleware = (req, res, next) => {
  if (!req.user || !req.profile) {
    return res.status(401).json({
      error: "Authentication required.",
      code: "AUTH_REQUIRED",
    });
  }
  if (normalizeRole(req.profile) !== "admin") {
    return res.status(403).json({
      error: "Administrator access required.",
      code: "ADMIN_REQUIRED",
    });
  }
  next();
};

const rateLimitStore = new Map();

const rateLimit = (maxRequests = 100, windowMs = 15 * 60 * 1000) => {
  return (req, res, next) => {
    const key = req.user ? req.user.uid : req.ip;
    const now = Date.now();

    if (!rateLimitStore.has(key)) {
      rateLimitStore.set(key, { count: 1, resetTime: now + windowMs });
      return next();
    }
    
    const userData = rateLimitStore.get(key);

    if (now > userData.resetTime) {
      userData.count = 1;
      userData.resetTime = now + windowMs;
    } else {
      userData.count += 1;
    }
    
    if (userData.count > maxRequests) {
      return res.status(429).json({
        error: "Too many requests",
        code: "RATE_LIMIT_EXCEEDED",
        retryAfter: Math.ceil((userData.resetTime - now) / 1000)
      });
    }
    
    next();
  };
};

module.exports = {
  authMiddleware,
  adminMiddleware,
  rateLimit
};
