# Firebase Authentication Migration

## What the migration script does

`scripts/migrateFirestoreUsersToAuth.js` defaults to a read-only dry run. It
reports invalid or duplicate email addresses, existing Auth matches, names of
legacy credential fields, and the proposed migration status. It never uses,
copies, or prints legacy password values.

Apply mode is restricted to one selected Firestore record. It creates a new
Firebase Auth account without a password when needed, preserves credentials on
existing Auth accounts, creates a sanitized UID-keyed profile, and adds
migration metadata to the original document. It never deletes user documents
or removes legacy password fields. Newly created accounts receive a Firebase
password setup email; email delivery failures leave the account in
`pending_password_setup` for retry/review.

## Staging procedure

1. Use a separate Firebase staging project and staging Admin credentials.
2. Deploy the application and `firestore.rules` to staging only:

   ```powershell
   firebase deploy --only firestore:rules --project staging-project-id
   ```

   Migrate a known administrator account first and verify its UID-keyed profile
   retains the admin role before relying on the admin UI.
3. Configure the Admin API with Application Default Credentials that can
   verify Firebase Auth users and read/write the required Firestore data. Set
   `FIREBASE_PROJECT_ID` to the staging project ID when it differs from the
   default project. The frontend and API use the same origin; no CORS or
   frontend API-base configuration is needed.
4. Set `FIREBASE_WEB_API_KEY` in the migration-script environment to the
   existing Firebase web API key. It is a public Firebase project identifier,
   not a service-account credential; do not put it in migration output.
5. Run the default dry run:

   ```powershell
   node scripts/migrateFirestoreUsersToAuth.js
   ```

6. For a single staging legacy account only, explicitly select the account and
   staging project:

   ```powershell
   node scripts/migrateFirestoreUsersToAuth.js --apply --email user@example.com --project-id staging-project-id
   ```

   If the record has no valid email or has duplicate email conflicts, use
   `--document-id` to select it for review; conflicts are reported and not
   linked. Apply mode rejects a target project that does not match the
   initialized Admin SDK project.
7. Verify the setup email, password setup, email verification, login, refresh,
   logout, UID-keyed profile, disabled-account handling, and admin/viewer API
   access. Rerun dry-run and the same single-account apply command to verify
   idempotency.

Never run apply mode without a staging project ID and a single-account
selector. This repository change does not run the script or migrate production
accounts.

## Rollback and cleanup

Before any legacy-password cleanup, the original Firestore documents remain
available, and failed account/profile writes are reported for reconciliation.
The script does not delete Auth users after partial failures. Repair partial
states by rerunning the single-account process after resolving conflicts.

Do not roll back to the old Firestore-password login. Once production migration
is approved, deploy the Firebase Auth application and rules together, retain
legacy fields during the validation period, and remove those fields only in a
separate, explicitly approved cleanup operation. After that cleanup, recovery
must use Firebase Auth rather than restoring plaintext credential checks.

## Security notes

- Keep service-account credentials server-side and out of the repository.
- Do not log passwords, reset links, ID tokens, or refresh tokens.
- The backend uses Firestore profile roles as canonical. Do not edit roles from
  the client or trust custom claims supplied by it.
- The rules file covers the collections found in this repository and denies
  unknown collections by default. Review rules again when adding collections.
