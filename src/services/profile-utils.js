function normalizeRole(profile = {}) {
  if (typeof profile.role === "string" && profile.role.trim()) {
    return profile.role.trim().toLowerCase();
  }
  return profile.isAdmin === true ? "admin" : "viewer";
}

function isProfileActive(profile = {}) {
  if (
    profile.disabled === true ||
    profile.active === false ||
    profile.isActive === false ||
    profile.status === false
  ) {
    return false;
  }
  if (typeof profile.status !== "string" || !profile.status.trim()) return true;
  return ["active", "enabled"].includes(profile.status.trim().toLowerCase());
}

module.exports = {
  normalizeRole,
  isProfileActive,
};
