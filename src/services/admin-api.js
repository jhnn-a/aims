const express = require("express");
const admin = require("firebase-admin");
const {
  authMiddleware,
  rateLimit,
} = require("../middleware/authMiddleware");
const verifyAdmin = require("../middleware/verifyAdmin");
const { isProfileActive, normalizeRole } = require("./profile-utils");

const router = express.Router();
const profileRoutes = express.Router();
const adminRoutes = express.Router();
const allowedRoles = new Set(["admin", "viewer"]);
const allowedStatuses = new Set(["active", "inactive"]);

if (admin.apps.length === 0) {
  const projectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    "joii-aims";
  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    ...(projectId ? { projectId } : {}),
  });
}
const db = admin.firestore();

router.use(express.json({ limit: "32kb" }));

const requireAdmin = [authMiddleware, verifyAdmin, rateLimit(60)];

function isValidEmail(email) {
  return (
    typeof email === "string" &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function serializeTimestamp(value) {
  if (value && typeof value.toDate === "function") {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value || null;
}

function safeUser(uid, data) {
  return {
    uid,
    email: typeof data.email === "string" ? data.email : "",
    username: typeof data.username === "string" ? data.username : "",
    role: normalizeRole(data),
    status: isProfileActive(data) ? "active" : "inactive",
    createdAt: serializeTimestamp(data.createdAt),
    updatedAt: serializeTimestamp(data.updatedAt),
    migrationStatus: data.migrationStatus || null,
    legacy: data.uid !== uid,
  };
}

async function writeAudit(req, actionType, description, affectedData = {}) {
  const timestamp = admin.firestore.FieldValue.serverTimestamp();
  await db.collection("userLogs").add({
    userId: req.user.uid,
    userName: req.profile.username || req.user.email || "Administrator",
    userEmail: req.user.email || "",
    actionType,
    description,
    affectedData,
    timestamp,
    createdAt: timestamp,
  });
}

profileRoutes.get("/profile", authMiddleware, async (req, res) => {
  try {
    let profile = req.profile;
    if (
      profile.migrationStatus === "pending_password_setup" ||
      profile.migrationStatus === "profile_linked"
    ) {
      profile = {
        ...profile,
        migrationStatus: "completed",
        updatedAt: new Date().toISOString(),
      };
      const batch = db.batch();
      batch.update(db.collection("users").doc(req.user.uid), {
        migrationStatus: "completed",
        updatedAt: profile.updatedAt,
      });
      const legacyDocs = await db
        .collection("users")
        .where("authUid", "==", req.user.uid)
        .get();
      legacyDocs.docs.forEach((legacyDoc) => {
        if (legacyDoc.id !== req.user.uid) {
          batch.update(legacyDoc.ref, {
            migrationStatus: "completed",
            migrationUpdatedAt: profile.updatedAt,
          });
        }
      });
      await batch.commit();
    }
    res.json({ user: safeUser(req.user.uid, profile) });
  } catch (error) {
    console.error("[API_ERROR] User profile could not be loaded.");
    res.status(503).json({
      error: "Your profile is temporarily unavailable.",
      code: "PROFILE_UNAVAILABLE",
    });
  }
});

profileRoutes.get("/metrics/admin-count", authMiddleware, async (req, res) => {
  try {
    const snapshot = await db.collection("users").get();
    const count = snapshot.docs.filter((userDoc) => {
      const profile = userDoc.data();
      return (
        profile.uid === userDoc.id &&
        normalizeRole(profile) === "admin" &&
        isProfileActive(profile)
      );
    }).length;
    res.json({ count });
  } catch (error) {
    console.error("[API_ERROR] Admin count could not be loaded.");
    res.status(503).json({
      error: "The user summary is temporarily unavailable.",
      code: "SUMMARY_UNAVAILABLE",
    });
  }
});

adminRoutes.get("/users", requireAdmin, async (req, res) => {
  try {
    const snapshot = await db.collection("users").get();
    const users = snapshot.docs
      .filter((userDoc) => {
        const profile = userDoc.data();
        return !(profile.authUid && profile.authUid !== userDoc.id);
      })
      .map((userDoc) => safeUser(userDoc.id, userDoc.data()));
    res.json({ users });
  } catch (error) {
    console.error("[API_ERROR] User list could not be loaded.");
    res.status(503).json({
      error: "Users are temporarily unavailable.",
      code: "USERS_UNAVAILABLE",
    });
  }
});

adminRoutes.post("/users", requireAdmin, async (req, res) => {
  const body = req.body || {};
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const username =
    typeof body.username === "string" ? body.username.trim() : "";

  if (
    Object.keys(body).some(
      (key) => key !== "email" && key !== "username"
    ) ||
    !isValidEmail(email) ||
    !username ||
    username.length > 100
  ) {
    return res.status(400).json({
      error: "Enter a valid email address and username.",
      code: "INVALID_USER_INPUT",
    });
  }

  try {
    const userRecord = await admin.auth().createUser({
      email,
      displayName: username,
      emailVerified: false,
      disabled: false,
    });
    const now = new Date().toISOString();
    const profile = {
      uid: userRecord.uid,
      email: userRecord.email,
      username,
      role: "viewer",
      status: "active",
      createdAt: now,
      updatedAt: now,
      migrationStatus: "pending_password_setup",
    };

    try {
      await db.collection("users").doc(userRecord.uid).create(profile);
    } catch (profileError) {
      console.error("[API_ERROR] New Auth account profile creation failed.");
      return res.status(500).json({
        error:
          "The Auth account was created, but its profile was not saved. Refresh the user list and contact an administrator before retrying.",
        code: "PROFILE_SAVE_FAILED",
      });
    }

    try {
      await writeAudit(req, "user_create", "Created a user account.", {
        targetUid: userRecord.uid,
        role: "viewer",
      });
    } catch (auditError) {
      console.error("[API_ERROR] User creation audit could not be recorded.");
      return res.status(500).json({
        error:
          "The account was created, but its audit record was not saved. Refresh the user list before retrying.",
        code: "AUDIT_LOG_FAILED",
      });
    }

    res.status(201).json({
      user: safeUser(userRecord.uid, profile),
      passwordSetupEmailRequired: true,
    });
  } catch (error) {
    const duplicate = error.code === "auth/email-already-exists";
    if (!duplicate) {
      console.error("[API_ERROR] Auth account creation failed.");
    }
    res.status(duplicate ? 409 : 400).json({
      error: duplicate
        ? "An account with that email already exists."
        : "The account could not be created.",
      code: duplicate ? "EMAIL_ALREADY_EXISTS" : "USER_CREATE_FAILED",
    });
  }
});

adminRoutes.patch("/users/:uid", requireAdmin, async (req, res) => {
  const { uid } = req.params;
  const updates = req.body || {};
  const allowedFields = new Set(["username", "email", "role", "status"]);
  const updateKeys = Object.keys(updates || {});

  if (!uid || updateKeys.length === 0 || updateKeys.some((key) => !allowedFields.has(key))) {
    return res.status(400).json({
      error: "The user update is invalid.",
      code: "INVALID_USER_UPDATE",
    });
  }
  if (
    Object.prototype.hasOwnProperty.call(updates, "username") &&
    (typeof updates.username !== "string" ||
      !updates.username.trim() ||
      updates.username.trim().length > 100)
  ) {
    return res.status(400).json({
      error: "Enter a valid username.",
      code: "INVALID_USERNAME",
    });
  }
  if (
    Object.prototype.hasOwnProperty.call(updates, "email") &&
    !isValidEmail(updates.email)
  ) {
    return res.status(400).json({
      error: "Enter a valid email address.",
      code: "INVALID_EMAIL",
    });
  }
  if (
    Object.prototype.hasOwnProperty.call(updates, "status") &&
    !allowedStatuses.has(updates.status)
  ) {
    return res.status(400).json({
      error: "The selected account status is not supported.",
      code: "INVALID_STATUS",
    });
  }
  if (uid === req.user.uid && updates.status === "inactive") {
    return res.status(400).json({
      error: "You cannot disable your own account.",
      code: "CANNOT_DISABLE_SELF",
    });
  }

  try {
    const profileRef = db.collection("users").doc(uid);
    const profileSnapshot = await profileRef.get();
    if (!profileSnapshot.exists || profileSnapshot.data().uid !== uid) {
      return res.status(404).json({
        error: "The user profile was not found or has not been migrated.",
        code: "PROFILE_NOT_FOUND",
      });
    }

    const currentProfile = profileSnapshot.data();
    if (
      Object.prototype.hasOwnProperty.call(updates, "role") &&
      !allowedRoles.has(updates.role) &&
      updates.role !== normalizeRole(currentProfile)
    ) {
      return res.status(400).json({
        error: "The selected role is not supported.",
        code: "INVALID_ROLE",
      });
    }
    if (
      uid === req.user.uid &&
      updates.role &&
      updates.role !== normalizeRole(currentProfile)
    ) {
      return res.status(400).json({
        error: "Ask another administrator to change your role.",
        code: "CANNOT_CHANGE_OWN_ROLE",
      });
    }
    const authUpdates = {};
    if (updates.email && updates.email.trim() !== currentProfile.email) {
      authUpdates.email = updates.email.trim();
      authUpdates.emailVerified = false;
    }
    if (updates.username) {
      authUpdates.displayName = updates.username.trim();
    }
    if (updates.status) {
      authUpdates.disabled = updates.status === "inactive";
    }

    const profileUpdates = {
      updatedAt: new Date().toISOString(),
    };
    if (updates.username) profileUpdates.username = updates.username.trim();
    if (updates.email) profileUpdates.email = updates.email.trim();
    if (updates.role) {
      profileUpdates.role = updates.role;
      profileUpdates.isAdmin = updates.role === "admin";
    }
    if (updates.status) profileUpdates.status = updates.status;

    const updatedProfile = { ...currentProfile, ...profileUpdates };
    const auditRef = db.collection("userLogs").doc();
    const timestamp = admin.firestore.FieldValue.serverTimestamp();
    let persistedProfile = updatedProfile;
    const persistProfileChange = async () => {
      await db.runTransaction(async (transaction) => {
        const usersSnapshot = await transaction.get(db.collection("users"));
        const targetDoc = usersSnapshot.docs.find(
          (userDoc) => userDoc.id === uid
        );
        if (!targetDoc || targetDoc.data().uid !== uid) {
          const error = new Error("USER_PROFILE_NOT_FOUND");
          error.code = "USER_PROFILE_NOT_FOUND";
          throw error;
        }

        const transactionProfile = targetDoc.data();
        const nextRole = updates.role || normalizeRole(transactionProfile);
        const nextStatus =
          updates.status ||
          (isProfileActive(transactionProfile) ? "active" : "inactive");
        const removesActiveAdmin =
          normalizeRole(transactionProfile) === "admin" &&
          isProfileActive(transactionProfile) &&
          (nextRole !== "admin" || nextStatus !== "active");
        if (
          removesActiveAdmin &&
          !usersSnapshot.docs.some((userDoc) => {
            if (userDoc.id === uid) return false;
            const profile = userDoc.data();
            return (
              profile.uid === userDoc.id &&
              normalizeRole(profile) === "admin" &&
              isProfileActive(profile)
            );
          })
        ) {
          const error = new Error("LAST_ADMIN_REQUIRED");
          error.code = "LAST_ADMIN_REQUIRED";
          throw error;
        }

        transaction.update(profileRef, profileUpdates);
        transaction.set(auditRef, {
          userId: req.user.uid,
          userName: req.profile.username || req.user.email || "Administrator",
          userEmail: req.user.email || "",
          actionType: updates.role ? "user_role_change" : "user_update",
          description: updates.role
            ? "Changed a user role."
            : "Updated a user account.",
          affectedData: {
            targetUid: uid,
            ...(updates.role ? { role: updates.role } : {}),
            ...(updates.status ? { status: updates.status } : {}),
          },
          timestamp,
          createdAt: timestamp,
        });
        persistedProfile = { ...transactionProfile, ...profileUpdates };
      });
    };

    if (updates.status === "inactive") {
      await persistProfileChange();
      if (Object.keys(authUpdates).length > 0) {
        await admin.auth().updateUser(uid, authUpdates);
      }
    } else {
      if (Object.keys(authUpdates).length > 0) {
        await admin.auth().updateUser(uid, authUpdates);
      }
      await persistProfileChange();
    }

    res.json({ user: safeUser(uid, persistedProfile) });
  } catch (error) {
    if (error.code === "LAST_ADMIN_REQUIRED") {
      return res.status(409).json({
        error: "At least one active administrator must remain.",
        code: "LAST_ADMIN_REQUIRED",
      });
    }
    if (error.code === "USER_PROFILE_NOT_FOUND") {
      return res.status(404).json({
        error: "The user profile was not found or has not been migrated.",
        code: "PROFILE_NOT_FOUND",
      });
    }
    if (error.code === "auth/user-not-found") {
      return res.status(404).json({
        error: "The Firebase Auth account was not found.",
        code: "AUTH_USER_NOT_FOUND",
      });
    }
    if (error.code === "auth/email-already-exists") {
      return res.status(409).json({
        error: "An account with that email already exists.",
        code: "EMAIL_ALREADY_EXISTS",
      });
    }
    console.error("[API_ERROR] User account update failed.");
    res.status(500).json({
      error:
        "The user update could not be completed. Refresh the user list before retrying.",
      code: "USER_UPDATE_FAILED",
    });
  }
});

adminRoutes.post("/users/:uid/password-reset", requireAdmin, async (req, res) => {
  const { uid } = req.params;
  if (!uid) {
    return res.status(400).json({
      error: "A user ID is required.",
      code: "UID_REQUIRED",
    });
  }

  try {
    const profileSnapshot = await db.collection("users").doc(uid).get();
    if (!profileSnapshot.exists || profileSnapshot.data().uid !== uid) {
      return res.status(404).json({
        error: "The user profile was not found or has not been migrated.",
        code: "PROFILE_NOT_FOUND",
      });
    }
    const profile = profileSnapshot.data();
    if (!isProfileActive(profile) || !isValidEmail(profile.email)) {
      return res.status(409).json({
        error: "This account cannot receive a password reset email.",
        code: "RESET_NOT_AVAILABLE",
      });
    }

    await writeAudit(req, "password_reset_initiated", "Initiated a password reset.", {
      targetUid: uid,
    });
    await admin.auth().revokeRefreshTokens(uid);
    res.json({ email: profile.email });
  } catch (error) {
    console.error("[API_ERROR] Password reset request could not be recorded.");
    res.status(503).json({
      error: "The password reset request could not be completed.",
      code: "PASSWORD_RESET_FAILED",
    });
  }
});

adminRoutes.post("/users/:uid/restore", requireAdmin, async (req, res) => {
  const { uid } = req.params;
  try {
    const profileRef = db.collection("users").doc(uid);
    const profileSnapshot = await profileRef.get();
    if (!profileSnapshot.exists || profileSnapshot.data().uid !== uid) {
      return res.status(404).json({
        error: "The user profile was not found or has not been migrated.",
        code: "PROFILE_NOT_FOUND",
      });
    }

    await admin.auth().updateUser(uid, { disabled: false });
    const profileUpdates = {
      status: "active",
      active: true,
      isActive: true,
      disabled: false,
      updatedAt: new Date().toISOString(),
    };
    const auditRef = db.collection("userLogs").doc();
    const timestamp = admin.firestore.FieldValue.serverTimestamp();
    await db.runTransaction(async (transaction) => {
      transaction.update(profileRef, profileUpdates);
      transaction.set(auditRef, {
        userId: req.user.uid,
        userName: req.profile.username || req.user.email || "Administrator",
        userEmail: req.user.email || "",
        actionType: "user_restore",
        description: "Restored a user account.",
        affectedData: { targetUid: uid },
        timestamp,
        createdAt: timestamp,
      });
    });

    res.json({
      user: safeUser(uid, { ...profileSnapshot.data(), ...profileUpdates }),
    });
  } catch (error) {
    console.error("[API_ERROR] User account restoration failed.");
    res.status(500).json({
      error: "The user account could not be restored.",
      code: "USER_RESTORE_FAILED",
    });
  }
});

router.use("/api/admin", adminRoutes);
router.use("/api", profileRoutes);
router.use("/api", adminRoutes);
router.use("/api", (req, res) => {
  res.status(404).json({
    error: "API route not found.",
    code: "API_NOT_FOUND",
  });
});

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status =
    Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500;
  console.error("[API_ERROR] Request could not be processed.");
  res.status(status).json({
    error:
      status < 500
        ? "The request could not be processed."
        : "An internal server error occurred.",
    code: status < 500 ? "INVALID_REQUEST" : "INTERNAL_ERROR",
  });
});

module.exports = router;
