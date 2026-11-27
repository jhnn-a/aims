import { useState, useEffect } from "react";
import {
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { auth, authPersistenceReady } from "../utils/firebase";
import "./LoginPage.css";

function LoginPage({ error, clearError }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState(error);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setLocalError(error);
  }, [error]);

  const handleEmailChange = (e) => {
    setEmail(e.target.value);
    setLocalError("");
    setNotice("");
    clearError?.();
  };

  const handlePasswordChange = (e) => {
    setPassword(e.target.value);
    setLocalError("");
    setNotice("");
    clearError?.();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLocalError("");
    setNotice("");
    clearError?.();
    try {
      await authPersistenceReady;
      const credential = await signInWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
      await reload(credential.user);

      if (!credential.user.emailVerified) {
        try {
          await sendEmailVerification(credential.user);
          setNotice(
            "A verification email was sent. Verify your email, then sign in again."
          );
        } catch (verificationError) {
          setLocalError(
            "We could not send a verification email. Please try again later."
          );
        } finally {
          await signOut(auth);
        }
      }
    } catch (err) {
      if (
        err.code === "auth/invalid-credential" ||
        err.code === "auth/user-not-found" ||
        err.code === "auth/wrong-password" ||
        err.code === "auth/invalid-email"
      ) {
        setLocalError("Invalid email or password.");
      } else if (err.code === "auth/user-disabled") {
        setLocalError("This account is disabled. Contact an administrator.");
      } else {
        setLocalError("Unable to sign in right now. Please try again.");
      }
    }
  };

  const handlePasswordReset = async () => {
    setLocalError("");
    setNotice("");
    if (!email.trim()) {
      setLocalError("Enter your email address to request a password reset.");
      return;
    }

    try {
      await authPersistenceReady;
      await sendPasswordResetEmail(auth, email.trim());
    } catch (resetError) {
      // Keep the response generic so account existence is not disclosed.
    }
    setNotice(
      "If an account exists for that email, password reset instructions will be sent."
    );
  };

  return (
    <main className="login-container">
      <div className="login-shell">
        <section className="login-brand-panel">
          <a
            className="login-brand-link"
            href="https://workstreamph.com/"
            aria-label="Visit the WorkstreamPH website"
          >
            <img
              src="/workstreamph-logo.png"
              alt="WorkstreamPH"
              className="login-brand-logo"
            />
          </a>
          <div className="login-brand-copy">
            <p className="login-brand-eyebrow">Assets &amp; operations</p>
            <h2>Keep your operations moving.</h2>
            <p>
              A clear view of your people, equipment, and inventory - all in
              one place.
            </p>
          </div>
          <div className="login-brand-footer">
            WorkstreamPH | Internal operations
          </div>
        </section>

        <form onSubmit={handleSubmit} className="login-form">
          <p className="login-eyebrow">WorkstreamPH operations</p>
          <h1 className="login-title">Welcome back</h1>
          <p className="login-subtitle">
            Sign in to access your asset and inventory workspace.
          </p>
          <label className="login-label" htmlFor="email">
            Email address
          </label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={handleEmailChange}
            onFocus={() => setLocalError("")}
            placeholder="Email address"
            className="login-input"
          />
          <label className="login-label" htmlFor="password">
            Password
          </label>
          <div className="login-password-wrapper">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={handlePasswordChange}
              onFocus={() => setLocalError("")}
              placeholder="Password"
              className="login-input"
              style={{ paddingRight: 40, marginBottom: 0 }}
            />
            <span
              onClick={() => setShowPassword((prev) => !prev)}
              className={`login-show-password${showPassword ? " active" : ""}`}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {"\u{1F441}"}
            </span>
          </div>
          {(localError || error) && (
            <div className="login-error" role="alert">
              {localError || error}
            </div>
          )}
          <button type="submit" className="login-button">
            Continue
          </button>
          <button
            type="button"
            onClick={handlePasswordReset}
            className="login-reset-link"
          >
            Forgot password?
          </button>
          {notice && (
            <div className="login-notice" role="status">
              {notice}
            </div>
          )}
        </form>
      </div>
    </main>
  );
}

export default LoginPage;
