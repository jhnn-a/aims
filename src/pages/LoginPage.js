import { useState, useEffect } from "react";
import {
  getFirestore,
  collection,
  getDocs,
  query,
  where,
} from "firebase/firestore";
import "./LoginPage.css";

function LoginPage({ onLogin, error }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState(error);

  useEffect(() => {
    setLocalError(error);
  }, [error]);

  const handleEmailChange = (e) => {
    setEmail(e.target.value);
    setLocalError("");
  };

  const handlePasswordChange = (e) => {
    setPassword(e.target.value);
    setLocalError("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLocalError("");
    try {
      const db = getFirestore();
      const usersRef = collection(db, "users");
      const q = query(usersRef, where("email", "==", email));
      const snapshot = await getDocs(q);
      if (!snapshot.empty) {
        const userDoc = snapshot.docs[0];
        const userData = userDoc.data();
        console.log("Fetched user data:", userData); // Debug log
        if (userData.password === password) {
          onLogin(userData, userDoc.id);
        } else {
          setLocalError("Invalid email or password.");
        }
      } else {
        setLocalError("Invalid email or password.");
      }
    } catch (err) {
      setLocalError("Login error: " + err.message);
      console.error("Firestore login error:", err);
    }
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
        </form>
      </div>
    </main>
  );
}

export default LoginPage;
