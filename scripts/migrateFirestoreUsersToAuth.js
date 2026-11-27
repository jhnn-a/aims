const admin = require("firebase-admin");
const {
  copyProfileFields,
  isValidEmail,
  legacyCredentialFieldNames,
  legacyPasswordFieldPresent,
  normalizeEmail,
  sanitizeLegacyRecord,
} = require("./authMigrationUtils");
const { isProfileActive, normalizeRole } = require("../src/services/profile-utils");

function parseArgs(args) {
  const options = { apply: false, email: "", documentId: "", projectId: "" };
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--apply") options.apply = true;
    if (args[index] === "--email") options.email = normalizeEmail(args[++index]);
    if (args[index] === "--document-id") options.documentId = args[++index];
    if (args[index] === "--project-id") options.projectId = args[++index];
  }
  return options;
}

async function listAuthUsers(auth) {
  const users = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

function serializeReport(record, status, extra = {}) {
  return {
    documentId: record.id,
    email: typeof record.data.email === "string" ? record.data.email : "",
    status,
    legacyPasswordFieldPresent:
      record.legacyPasswordFieldPresent ||
      legacyPasswordFieldPresent(record.data),
    legacyCredentialFieldsPresent:
      record.legacyCredentialFieldsPresent ||
      legacyCredentialFieldNames(record.data),
    ...extra,
  };
}

function classifyLegacyUsers(
  records,
  authUsers,
  targetEmail,
  targetDocumentId = ""
) {
  const eligible = records.filter((record) => record.data.uid !== record.id);
  const selected = targetDocumentId
    ? eligible.filter((record) => record.id === targetDocumentId)
    : targetEmail
    ? eligible.filter(
        (record) => normalizeEmail(record.data.email) === targetEmail
      )
    : eligible;
  const emailCounts = new Map();
  eligible.forEach((record) => {
    const email = normalizeEmail(record.data.email);
    if (email) emailCounts.set(email, (emailCounts.get(email) || 0) + 1);
  });
  const authByEmail = new Map();
  authUsers.forEach((user) => {
    const email = normalizeEmail(user.email);
    if (!email) return;
    const matches = authByEmail.get(email) || [];
    matches.push(user);
    authByEmail.set(email, matches);
  });

  return selected.map((record) => {
    const email = normalizeEmail(record.data.email);
    if (!isValidEmail(email)) {
      return { record, status: "pending_review", reason: "invalid_or_missing_email" };
    }
    if ((emailCounts.get(email) || 0) > 1) {
      return { record, status: "conflict", reason: "duplicate_firestore_email" };
    }
    const authMatches = authByEmail.get(email) || [];
    if (authMatches.length > 1) {
      return { record, status: "conflict", reason: "duplicate_auth_email" };
    }
    const linkedUid = record.data.authUid;
    if (
      linkedUid &&
      (!authMatches.length || authMatches[0].uid !== linkedUid)
    ) {
      return { record, status: "conflict", reason: "auth_uid_mismatch" };
    }
    return {
      record,
      email,
      authUser: authMatches[0] || null,
      status:
        record.data.migrationStatus === "completed" &&
        authMatches.length === 1 &&
        (!linkedUid || authMatches[0].uid === linkedUid)
          ? "completed"
          : record.data.authAccountCreatedByMigration === true &&
            record.data.migrationStatus === "pending_password_setup" &&
            authMatches.length === 1
          ? "pending_password_setup"
          : authMatches.length
          ? "profile_linked"
          : "pending_password_setup",
    };
  });
}

async function sendPasswordSetupEmail(email, apiKey) {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestType: "PASSWORD_RESET",
        email,
      }),
    }
  );
  if (!response.ok) {
    throw new Error("PASSWORD_SETUP_EMAIL_FAILED");
  }
}

async function applyRecord(item, services, webApiKey) {
  const { db, auth } = services;
  const { record } = item;
  let authUser = item.authUser;
  let createdByMigration = false;

  if (!authUser) {
    authUser = await auth.createUser({
      email: item.email,
      displayName:
        typeof record.data.username === "string" ? record.data.username : undefined,
      emailVerified: false,
      disabled: !isProfileActive(record.data),
    });
    createdByMigration = true;
  }

  if (authUser.uid === record.id) {
    return serializeReport(record, "conflict", {
      reason: "legacy_document_id_matches_auth_uid",
      authUid: authUser.uid,
    });
  }

  const profileRef = db.collection("users").doc(authUser.uid);
  const existingProfileSnapshot = await profileRef.get();
  const existingProfile = existingProfileSnapshot.exists
    ? existingProfileSnapshot.data()
    : {};

  if (
    existingProfileSnapshot.exists &&
    (existingProfile.uid !== authUser.uid ||
      normalizeEmail(existingProfile.email) !== item.email ||
      Object.keys(existingProfile).some((key) =>
        /(password|token|secret|credential|salt|hash)/i.test(key)
      ))
  ) {
    return serializeReport(record, "conflict", {
      reason: "canonical_profile_conflict",
      authUid: authUser.uid,
    });
  }

  const now = new Date().toISOString();
  const role = normalizeRole(
    Object.keys(existingProfile).length ? existingProfile : record.data
  );
  const resolvedRole =
    Object.keys(existingProfile).length === 0 && record.data.isAdmin === true
      ? "admin"
      : role;
  const profile = {
    ...copyProfileFields(record.data),
    ...copyProfileFields(existingProfile),
    uid: authUser.uid,
    email: authUser.email,
    username:
      existingProfile.username ||
      record.data.username ||
      authUser.displayName ||
      "",
    role: resolvedRole,
    isAdmin: resolvedRole === "admin",
    status: isProfileActive(
      Object.keys(existingProfile).length ? existingProfile : record.data
    )
      ? "active"
      : "inactive",
    createdAt: existingProfile.createdAt || record.data.createdAt || now,
    updatedAt: now,
    migrationStatus: item.status,
    authAccountCreatedByMigration:
      createdByMigration ||
      record.data.authAccountCreatedByMigration === true,
    migrationErrorCode: null,
  };

  await profileRef.set(profile, { merge: true });
  await db.collection("users").doc(record.id).set(
    {
      authUid: authUser.uid,
      migrationStatus: item.status,
      authAccountCreatedByMigration:
        createdByMigration ||
        record.data.authAccountCreatedByMigration === true,
      migrationUpdatedAt: now,
    },
    { merge: true }
  );

  const shouldSendSetupEmail =
    item.status === "pending_password_setup" &&
    (createdByMigration ||
      record.data.authAccountCreatedByMigration === true) &&
    isProfileActive(record.data) &&
    !record.data.setupEmailSentAt;
  if (shouldSendSetupEmail) {
    try {
      await sendPasswordSetupEmail(item.email, webApiKey);
    } catch (error) {
      await Promise.all([
        profileRef.set(
          { migrationStatus: "pending_password_setup", migrationErrorCode: "setup_email_failed" },
          { merge: true }
        ),
        db.collection("users").doc(record.id).set(
          {
            migrationStatus: "pending_password_setup",
            migrationErrorCode: "setup_email_failed",
            migrationUpdatedAt: new Date().toISOString(),
          },
          { merge: true }
        ),
      ]);
      return serializeReport(record, "failed", {
        reason: "setup_email_failed",
        authUid: authUser.uid,
      });
    }
    const sentAt = new Date().toISOString();
    await Promise.all([
      profileRef.set(
        { setupEmailSentAt: sentAt, migrationErrorCode: null },
        { merge: true }
      ),
      db.collection("users").doc(record.id).set(
        {
          setupEmailSentAt: sentAt,
          migrationErrorCode: null,
          migrationUpdatedAt: sentAt,
        },
        { merge: true }
      ),
    ]);
  }

  return serializeReport(record, item.status, {
    authUid: authUser.uid,
    passwordSetupEmailSent: shouldSendSetupEmail,
  });
}

async function runMigration(options = {}) {
  if (
    options.apply &&
    ((!options.email && !options.documentId) || !options.projectId)
  ) {
    throw new Error(
      "Apply mode requires one --email or --document-id and an explicit --project-id."
    );
  }

  const projectId =
    options.projectId ||
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT;

  if (admin.apps.length === 0) {
    admin.initializeApp({
      credential: admin.credential.applicationDefault(),
      ...(projectId ? { projectId } : {}),
    });
  }
  const actualProjectId = admin.app().options.projectId;
  if (options.apply && actualProjectId !== options.projectId) {
    throw new Error("The requested project does not match the initialized Firebase project.");
  }

  const db = admin.firestore();
  const auth = admin.auth();
  const [userSnapshot, authUsers] = await Promise.all([
    db.collection("users").get(),
    listAuthUsers(auth),
  ]);
  const records = userSnapshot.docs.map((document) => {
    const sourceData = document.data();
    return {
      id: document.id,
      data: sanitizeLegacyRecord(sourceData),
      legacyPasswordFieldPresent: legacyPasswordFieldPresent(sourceData),
      legacyCredentialFieldsPresent: legacyCredentialFieldNames(sourceData),
    };
  });
  const classified = classifyLegacyUsers(
    records,
    authUsers,
    options.email,
    options.documentId
  );

  if (options.apply && classified.length !== 1) {
    throw new Error("Apply mode must resolve to exactly one legacy user record.");
  }

  if (options.apply) {
    const item = classified[0];
    if (item.status === "conflict" || item.status === "pending_review") {
      const now = new Date().toISOString();
      await db.collection("users").doc(item.record.id).set(
        {
          migrationStatus: item.status,
          migrationReason: item.reason,
          migrationUpdatedAt: now,
        },
        { merge: true }
      );
      return [serializeReport(item.record, item.status, { reason: item.reason })];
    }
    if (
      item.status === "pending_password_setup" &&
      isProfileActive(item.record.data) &&
      (!item.authUser ||
        (item.record.data.authAccountCreatedByMigration === true &&
          !item.record.data.setupEmailSentAt)) &&
      !process.env.FIREBASE_WEB_API_KEY
    ) {
      throw new Error(
        "FIREBASE_WEB_API_KEY is required to send the Firebase password setup email."
      );
    }

    try {
      const result = await applyRecord(
        item,
        { db, auth },
        process.env.FIREBASE_WEB_API_KEY
      );
      if (result.status === "conflict") {
        await db.collection("users").doc(item.record.id).set(
          {
            migrationStatus: "conflict",
            migrationReason: result.reason,
            migrationUpdatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      }
      return [result];
    } catch (error) {
      await db.collection("users").doc(item.record.id).set(
        {
          migrationStatus: "failed",
          migrationReason: "migration_step_failed",
          migrationUpdatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      return [
        serializeReport(item.record, "failed", {
          reason: "migration_step_failed",
        }),
      ];
    }
  }

  return classified.map((item) =>
    serializeReport(item.record, item.status, {
      ...(item.reason ? { reason: item.reason } : {}),
      ...(item.authUser ? { authUid: item.authUser.uid } : {}),
    })
  );
}

if (require.main === module) {
  const options = parseArgs(process.argv.slice(2));
  runMigration(options)
    .then((report) => {
      console.log(
        JSON.stringify(
          {
            mode: options.apply ? "apply-single-account" : "dry-run",
            projectId:
              options.projectId ||
              process.env.FIREBASE_PROJECT_ID ||
              process.env.GCLOUD_PROJECT ||
              process.env.GOOGLE_CLOUD_PROJECT ||
              "from-application-default-credentials",
            report,
          },
          null,
          2
        )
      );
      if (report.some((item) => item.status === "failed")) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error(
        `Migration stopped: ${
          error.code === "auth/insufficient-permission"
            ? "insufficient_firebase_permissions"
            : "migration_configuration_or_service_error"
        }`
      );
      process.exitCode = 1;
    });
}

module.exports = {
  classifyLegacyUsers,
  parseArgs,
  runMigration,
};
