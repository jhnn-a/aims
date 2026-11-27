import { CurrentUserProvider, useCurrentUser } from "./CurrentUserContext";
import { ThemeProvider } from "./context/ThemeContext";
import {
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import Header from "./layout/Header";
import Sidebar from "./layout/Sidebar";
import Dashboard from "./pages/Dashboard";
import CompanyAssets from "./pages/CompanyAssets";
import Employee from "./pages/Employee";
import Clients from "./pages/Clients";
import UnitSpecs from "./pages/UnitSpecs";
import UserManagement from "./pages/UserManagement";
import UserLogs from "./pages/UserLogs";
import { SnackbarProvider, SnackbarContainer } from "./components/Snackbar";
import LastTagsFloatingWindow from "./components/LastTagsFloatingWindow";
import LoginPage from "./pages/LoginPage";
import LoadingSpinner from "./components/LoadingSpinner";
import "./App.css";

function App() {
  return (
    <ThemeProvider>
      <CurrentUserProvider>
        <AppContent />
      </CurrentUserProvider>
    </ThemeProvider>
  );
}

function AppContent() {
  const {
    currentUser,
    authLoading,
    authError,
    setAuthError,
    logout,
  } = useCurrentUser();

  if (authLoading) {
    return <LoadingSpinner />;
  }

  if (!currentUser) {
    return <LoginPage error={authError} clearError={() => setAuthError("")} />;
  }

  return (
    <SnackbarProvider>
      <Header onLogout={logout} />
      <div className="app-main">
        <Sidebar className="sidebar" user={currentUser} />
        <main className="main-content">
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/company-assets" element={<CompanyAssets />} />
            <Route path="/employees" element={<Employee />} />
            <Route path="/clients" element={<Clients />} />
            <Route path="/unit-specs" element={<UnitSpecs />} />
            <Route
              path="/user-management"
              element={
                currentUser.role === "admin" ? (
                  <UserManagement />
                ) : (
                  <Navigate to="/dashboard" replace />
                )
              }
            />
            <Route
              path="/user-logs"
              element={
                currentUser.role === "admin" ? (
                  <UserLogs />
                ) : (
                  <Navigate to="/dashboard" replace />
                )
              }
            />
            <Route
              path="*"
              element={<Navigate to="/dashboard" replace />}
            />
          </Routes>
        </main>
      </div>
      <SnackbarContainer />
      <LastTagsFloatingWindow />
    </SnackbarProvider>
  );
}

export default App;
