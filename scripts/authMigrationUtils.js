const sensitiveFieldPattern =
  /(password|passphrase|passwordhash|token|secret|credential|salt|hash|migration|authuid)/i;
const storedSecretFieldPattern =
  /(password|passphrase|token|secret|credential|salt|hash)/i;
const credentialFieldPattern = /(password|passphrase|passwd|salt|hash)/i;

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isValidEmail(value) {
  const email = normalizeEmail(value);
  return (
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function copyProfileFields(source = {}) {
  return Object.keys(source).reduce((profile, key) => {
    if (!sensitiveFieldPattern.test(key)) {
      profile[key] = source[key];
    }
    return profile;
  }, {});
}

function sanitizeLegacyRecord(source = {}) {
  return Object.keys(source).reduce((record, key) => {
    if (!storedSecretFieldPattern.test(key)) {
      record[key] = source[key];
    }
    return record;
  }, {});
}

function legacyPasswordFieldPresent(source = {}) {
  return Object.prototype.hasOwnProperty.call(source, "password");
}

function legacyCredentialFieldNames(source = {}) {
  return Object.keys(source).filter((key) => credentialFieldPattern.test(key));
}

module.exports = {
  normalizeEmail,
  isValidEmail,
  copyProfileFields,
  sanitizeLegacyRecord,
  legacyPasswordFieldPresent,
  legacyCredentialFieldNames,
};
