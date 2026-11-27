const admin = require("firebase-admin");
const { normalizeRole } = require("../services/profile-utils");

module.exports = async function verifyAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      error: "Authentication required.",
      code: "AUTH_REQUIRED",
    });
  }

  try {
    const profile =
      req.profile ||
      (
        await admin
          .firestore()
          .collection("users")
          .doc(req.user.uid)
          .get()
      ).data();

    if (
      !profile ||
      profile.uid !== req.user.uid ||
      normalizeRole(profile) !== "admin"
    ) {
      return res.status(403).json({
        error: "Administrator access required.",
        code: "ADMIN_REQUIRED",
      });
    }

    req.profile = profile;
    next();
  } catch (error) {
    console.error("[AUTH_ERROR] Administrator authorization failed.");
    return res.status(503).json({
      error: "Authorization is temporarily unavailable.",
      code: "AUTH_SERVICE_UNAVAILABLE",
    });
  }
};
