import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { adminApiRequest } from "./services/adminApiClient";
import { auth, authPersistenceReady } from "./utils/firebase";

const CurrentUserContext = createContext(null);

export function CurrentUserProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    let active = true;
    let eventNumber = 0;
    let unsubscribe;

    try {
      window.localStorage.removeItem("currentUser");
    } catch (error) {
      setAuthError(
        "Legacy session data could not be cleared. Clear this site's stored data before continuing."
      );
    }

    const handleAuthState = async (authUser) => {
      const currentEvent = ++eventNumber;
      setAuthLoading(true);

      if (!authUser) {
        setCurrentUser(null);
        setAuthLoading(false);
        return;
      }

      if (!authUser.emailVerified) {
        setCurrentUser(null);
        setAuthError("Verify your email address before continuing.");
        setAuthLoading(false);
        return;
      }

      try {
        const response = await adminApiRequest("/profile");
        if (active && currentEvent === eventNumber) {
          setCurrentUser(response.user);
          setAuthError("");
        }
      } catch (error) {
        if (active && currentEvent === eventNumber) {
          setCurrentUser(null);
          setAuthError(error.message);
          if (auth.currentUser?.uid === authUser.uid) {
            try {
              await signOut(auth);
            } catch (signOutError) {
              setAuthError(
                "The profile could not be loaded and sign-out did not complete."
              );
            }
          }
        }
      } finally {
        if (active && currentEvent === eventNumber) {
          setAuthLoading(false);
        }
      }
    };

    authPersistenceReady
      .then(() => {
        if (active) {
          unsubscribe = onAuthStateChanged(
            auth,
            handleAuthState,
            () => {
              if (!active) return;
              setCurrentUser(null);
              setAuthError("Authentication is temporarily unavailable.");
              setAuthLoading(false);
            }
          );
        }
      })
      .catch(() => {
        if (!active) return;
        setCurrentUser(null);
        setAuthError("Authentication is temporarily unavailable.");
        setAuthLoading(false);
      });

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const logout = useCallback(async () => {
    setAuthError("");
    try {
      await signOut(auth);
    } catch (error) {
      setAuthError("Sign-out could not be completed. Please try again.");
      throw error;
    }
  }, []);

  const value = useMemo(
    () => ({
      currentUser,
      setCurrentUser,
      authLoading,
      authError,
      setAuthError,
      logout,
    }),
    [currentUser, authLoading, authError, logout]
  );

  return (
    <CurrentUserContext.Provider value={value}>
      {children}
    </CurrentUserContext.Provider>
  );
}

export function useCurrentUser() {
  return useContext(CurrentUserContext);
}
