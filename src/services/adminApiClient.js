import { signOut } from "firebase/auth";
import { auth } from "../utils/firebase";

export async function adminApiRequest(path, options = {}) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Please sign in again.");
  }

  const idToken = await user.getIdToken();
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
      Authorization: `Bearer ${idToken}`,
    },
  });

  let result = {};
  try {
    result = await response.json();
  } catch (error) {
    if (response.ok) {
      throw new Error("The server returned an invalid response.");
    }
  }

  if (!response.ok) {
    if (response.status === 401 && result.code === "INVALID_TOKEN") {
      await signOut(auth);
    }
    throw new Error(result.error || "The request could not be completed.");
  }
  return result;
}
