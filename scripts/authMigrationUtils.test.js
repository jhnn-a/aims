const test = require("node:test");
const assert = require("node:assert/strict");
const {
  copyProfileFields,
  isValidEmail,
  legacyCredentialFieldNames,
  legacyPasswordFieldPresent,
  normalizeEmail,
  sanitizeLegacyRecord,
} = require("./authMigrationUtils");
const { classifyLegacyUsers } = require("./migrateFirestoreUsersToAuth");
const { isProfileActive, normalizeRole } = require("../src/services/profile-utils");

test("email validation normalizes whitespace and case", () => {
  assert.equal(normalizeEmail(" USER@example.com "), "user@example.com");
  assert.equal(isValidEmail(" USER@example.com "), true);
  assert.equal(isValidEmail("not-an-email"), false);
  assert.equal(isValidEmail(undefined), false);
});

test("profile copying excludes credential and migration fields", () => {
  const copied = copyProfileFields({
    username: "A User",
    email: "user@example.com",
    password: "must-not-copy",
    refreshToken: "must-not-copy",
    migrationStatus: "pending_review",
  });

  assert.deepEqual(copied, {
    username: "A User",
    email: "user@example.com",
  });
  assert.equal(
    legacyPasswordFieldPresent({ password: "" }),
    true
  );
  assert.equal(legacyPasswordFieldPresent({ username: "A User" }), false);
});

test("legacy record sanitization removes secrets while retaining migration metadata", () => {
  const sanitized = sanitizeLegacyRecord({
    email: "user@example.com",
    password: "legacy",
    passwordHash: "hash",
    accessToken: "token",
    authUid: "auth-uid",
    migrationStatus: "pending_password_setup",
  });

  assert.deepEqual(sanitized, {
    email: "user@example.com",
    authUid: "auth-uid",
    migrationStatus: "pending_password_setup",
  });
  assert.deepEqual(
    legacyCredentialFieldNames({
      password: "legacy",
      passwordHash: "hash",
      refreshToken: "token",
    }),
    ["password", "passwordHash"]
  );
});

test("classification reports duplicate Firestore emails without exposing credentials", () => {
  const report = classifyLegacyUsers(
    [
      { id: "doc-a", data: { email: "user@example.com", password: "secret" } },
      { id: "doc-b", data: { email: " USER@example.com " } },
    ],
    [],
    ""
  );

  assert.deepEqual(
    report.map((item) => item.status),
    ["conflict", "conflict"]
  );
  assert.equal(report[0].reason, "duplicate_firestore_email");
});

test("document-scoped apply still detects matching legacy email records", () => {
  const report = classifyLegacyUsers(
    [
      { id: "doc-a", data: { email: "user@example.com" } },
      { id: "doc-b", data: { email: "user@example.com" } },
    ],
    [],
    "",
    "doc-a"
  );

  assert.equal(report.length, 1);
  assert.equal(report[0].status, "conflict");
  assert.equal(report[0].reason, "duplicate_firestore_email");
});

test("existing Auth credentials are linked without requesting a reset email", () => {
  const report = classifyLegacyUsers(
    [
      {
        id: "legacy-doc",
        data: {
          email: "user@example.com",
          migrationStatus: "pending_password_setup",
        },
      },
    ],
    [{ uid: "auth-uid", email: "user@example.com" }],
    ""
  );

  assert.equal(report[0].status, "profile_linked");
});

test("migration-created Auth accounts retain pending setup state for safe retry", () => {
  const report = classifyLegacyUsers(
    [
      {
        id: "legacy-doc",
        data: {
          email: "user@example.com",
          authUid: "auth-uid",
          authAccountCreatedByMigration: true,
          migrationStatus: "pending_password_setup",
        },
      },
    ],
    [{ uid: "auth-uid", email: "user@example.com" }],
    ""
  );

  assert.equal(report[0].status, "pending_password_setup");
});

test("profile authorization recognizes inactive flags and legacy admin roles", () => {
  assert.equal(isProfileActive({ active: false }), false);
  assert.equal(isProfileActive({ status: "disabled" }), false);
  assert.equal(isProfileActive({ status: "active", disabled: true }), false);
  assert.equal(isProfileActive({ status: "active" }), true);
  assert.equal(normalizeRole({ isAdmin: true }), "admin");
});
