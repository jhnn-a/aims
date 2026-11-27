# AIMS Authentication and Login Flow

This document describes the current authentication design for developers and
AI coding assistants. Firebase Authentication is the source of truth for
credentials and login state. Firestore stores application profiles and roles;
it does not validate or store passwords for the new login flow.

## Login flow

1. `src/pages/LoginPage.js` waits for Firebase Auth persistence setup, then calls
   `signInWithEmailAndPassword()` with the trimmed email and entered password.
   Firebase Authentication validates the credentials.
2. The page reloads the Firebase user to refresh its email-verification state.
   If the email is not verified, the page sends a verification email and signs
   out. An unverified user cannot enter the application.
3. `src/CurrentUserContext.js` listens to Firebase Auth with
   `onAuthStateChanged()`. For a signed-in, verified user, it calls
   `GET /api/profile`.
4. `src/services/adminApiClient.js` obtains a Firebase ID token from the
   current Auth user and sends it as `Authorization: Bearer <token>`.
5. `src/middleware/authMiddleware.js` verifies the token with Firebase Admin
   SDK, checks revocation, loads the Auth account, and looks up the Firestore
   profile at `users/{FirebaseAuthUID}`. The profile's `uid` must match that
   document ID. The account and profile must be active, and the email must be
   verified.
6. `src/services/admin-api.js` returns a sanitized profile. The React app keeps
   it in memory and renders the authenticated application.

If authentication state or profile loading fails, the app does not treat a
cached profile as a session and signs out when appropriate. The login page
displays the resulting error.

## Profile and authorization rules

The canonical profile document ID is the Firebase Auth UID:

```text
users/{firebaseAuthUID}
  uid
  email
  username
  role
  status
  createdAt
  updatedAt
```

Firestore profile roles are the authorization source. Administrative API routes
verify the Firebase ID token and then check the profile role server-side using
`src/middleware/verifyAdmin.js`. Do not trust a UID, role, or admin flag sent by
the browser.

The backend requires a UID-keyed profile. It does not fall back to searching
legacy documents by email or compare passwords stored in Firestore. A legacy
account must be linked through the single-account migration process in
`AUTH_MIGRATION.md`; do not create a duplicate Firebase Auth account to fix a
missing profile.

## Sessions, logout, and passwords

- Firebase Auth uses browser session persistence. A valid session is restored
  after a page refresh in that browser session.
- The profile is held in React memory, not persisted as authentication proof in
  `localStorage`. The old `currentUser` localStorage entry is removed on startup.
- Logout calls Firebase Auth `signOut()`.
- The login page's password-reset action calls Firebase Auth
  `sendPasswordResetEmail()` and displays a generic confirmation so it does not
  disclose whether an email belongs to an account.
- Administrative account creation and password-reset actions use protected
  APIs and Firebase Auth. Passwords and reset links must never be logged or
  stored in Firestore.

## API and server

The Express server in `server.js` serves the React build and API from the same
origin (port 3001 by default). Firebase Authentication and Firestore remain
Google-hosted services. Protected browser requests use relative `/api/...`
paths; ID tokens are sent in request headers, not stored by application code in
localStorage.

## Common authentication errors

| API code | Meaning | Resolution |
| --- | --- | --- |
| `AUTH_REQUIRED` | The request has no Firebase ID token. | Sign in again. |
| `INVALID_TOKEN` | The token is invalid, expired, or revoked. | Sign in again. |
| `PROFILE_NOT_FOUND` | `users/{uid}` does not exist. | Review and apply a single-account legacy profile link if appropriate. |
| `PROFILE_UID_MISMATCH` | The profile UID does not match the Auth UID. | Reconcile the profile; do not bypass the check. |
| `ACCOUNT_DISABLED` | The Auth account or profile is inactive. | An administrator must review the account. |
| `EMAIL_NOT_VERIFIED` | Firebase Auth reports an unverified email. | Complete email verification, then sign in again. |
| `AUTH_SERVICE_UNAVAILABLE` | The backend could not verify the token or load account data. | Check backend Firebase Admin credentials, project, and service availability. |

## Guidance for future changes

- Keep Firebase Auth as the only password verifier.
- Keep profile reads and privileged account operations behind the backend API.
- Preserve UID-keyed profiles and server-side role checks.
- Never add password/hash fields, ID tokens, or refresh tokens to Firestore or
  application-managed localStorage.
- Do not automatically link accounts by email at login; use the reviewed
  migration process to handle duplicates and legacy records safely.

## Source files

- Login form and email verification: `src/pages/LoginPage.js`
- Auth session and profile loading: `src/CurrentUserContext.js`
- Firebase client initialization and persistence: `src/utils/firebase.js`
- ID-token API client: `src/services/adminApiClient.js`
- Token verification: `src/middleware/authMiddleware.js`
- Admin authorization: `src/middleware/verifyAdmin.js`
- Profile and administrative API routes: `src/services/admin-api.js`
- Single-account legacy migration: `scripts/migrateFirestoreUsersToAuth.js`
- Session details: `AUTH_PERSISTENCE.md`
- Migration procedure: `AUTH_MIGRATION.md`
