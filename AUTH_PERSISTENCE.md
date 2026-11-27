# Firebase Authentication Sessions

The application uses Firebase Authentication as the source of truth for login
state. `CurrentUserContext` listens with `onAuthStateChanged`, then loads the
sanitized Firestore profile through the authenticated backend profile endpoint.
The profile object is held in React memory and is not written to localStorage.

Firebase Auth uses browser session persistence so a valid session survives a
page refresh in the same browser session. Logging out calls Firebase Auth
`signOut()`. On startup, the app removes the previous `currentUser` localStorage
entry and never treats it as proof of authentication.

Users must verify their email address before entering the application. New
accounts receive a password setup email; unverified users receive a verification
email after their first sign-in attempt. Password reset requests use Firebase
Authentication and show a generic response that does not reveal whether an
account exists.

The backend verifies ID tokens and checks that the associated Auth account and
Firestore profile are active. User profile reads and all administrative actions
go through the backend; client-provided roles and UIDs are not authorization
inputs. Administrative password-reset requests revoke the target account's
refresh tokens; the backend rejects revoked ID tokens and the client signs out
when it receives an invalid-token response.
