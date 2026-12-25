(function () {
  function loadGoogleIdentityServices() {
    return new Promise((resolve, reject) => {
      if (window.google?.accounts?.id) {
        resolve();
        return;
      }

      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Google sign-in could not be loaded. Please try again later."));
      document.head.appendChild(script);
    });
  }

  async function handleGoogleCredential(response, role, status, staffRole) {
    status.textContent = "Verifying your Google account...";

    try {
      const verificationResponse = await window.proFitnessApiFetch(`/api/auth/google/${role}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          credential: response.credential,
          ...(staffRole ? { staffRole } : {})
        })
      });
      const result = await verificationResponse.json();
      if (!verificationResponse.ok) {
        throw new Error(result.message || "Google sign-in failed.");
      }

      if (role === "admin") {
        sessionStorage.removeItem("adminGoogleAccessToken");
        localStorage.setItem("adminLoggedIn", "true");
        localStorage.setItem("adminEmail", result.email);
        localStorage.removeItem("adminPhone");
        localStorage.removeItem("userLoggedIn");
        localStorage.removeItem("userEmail");
        localStorage.removeItem("userPhone");
        localStorage.removeItem("staffLoggedIn");
        localStorage.removeItem("staffEmail");
        localStorage.removeItem("staffPhone");
        localStorage.removeItem("staffRole");
        window.location.replace("admin.html");
        return;
      }

      if (role === "staff") {
        sessionStorage.removeItem("adminGoogleAccessToken");
        localStorage.setItem("staffLoggedIn", "true");
        localStorage.setItem("staffEmail", result.email);
        localStorage.setItem("staffRole", result.staffRole);
        localStorage.removeItem("staffPhone");
        localStorage.removeItem("adminLoggedIn");
        localStorage.removeItem("adminEmail");
        localStorage.removeItem("adminPhone");
        localStorage.removeItem("userLoggedIn");
        localStorage.removeItem("userEmail");
        localStorage.removeItem("userPhone");
        const safeNextPath = window.getSafeStaffSignInNextPath?.();
        const destination = safeNextPath ||
          (result.staffRole === "turf-staff" ? "turf.html" : "staff.html");
        window.location.replace(destination);
        return;
      }

      sessionStorage.removeItem("adminGoogleAccessToken");
      localStorage.setItem("userLoggedIn", "true");
      localStorage.setItem("userEmail", result.email);
      localStorage.removeItem("userPhone");
      localStorage.removeItem("adminLoggedIn");
      localStorage.removeItem("adminEmail");
      localStorage.removeItem("adminPhone");
      localStorage.removeItem("staffLoggedIn");
      localStorage.removeItem("staffEmail");
      localStorage.removeItem("staffPhone");
      localStorage.removeItem("staffRole");
      window.location.replace("gym.html");
    } catch (error) {
      console.error(`Google ${role} sign-in failed:`, error);
      status.textContent = error.message || "Google sign-in failed. Please try again.";
    }
  }

  async function handleGoogleAdminAuthorization(response, status) {
    if (response.error || !response.access_token) {
      status.textContent = response.error === "access_denied"
        ? "Google blocked access because this OAuth app is in Testing. In Google Cloud Console, open Google Auth Platform → Audience → Test users and add the exact Google account you selected. Use an account authorized for admin access, then try again. For general access, publish the app and complete Google's verification if required."
        : response.error_description || response.error || "Google sign-in was not completed.";
      return;
    }

    status.textContent = "Verifying Google account and spreadsheet access...";
    try {
      const verificationResponse = await window.proFitnessApiFetch("/api/auth/google/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken: response.access_token })
      });
      const result = await verificationResponse.json();
      if (!verificationResponse.ok) {
        throw new Error(result.message || "Google sign-in failed.");
      }

      sessionStorage.setItem("adminGoogleAccessToken", response.access_token);
      localStorage.setItem("adminLoggedIn", "true");
      localStorage.setItem("adminEmail", result.email);
      localStorage.removeItem("adminPhone");
      localStorage.removeItem("userLoggedIn");
      localStorage.removeItem("userEmail");
      localStorage.removeItem("userPhone");
      localStorage.removeItem("staffLoggedIn");
      localStorage.removeItem("staffEmail");
      localStorage.removeItem("staffPhone");
      localStorage.removeItem("staffRole");
      window.location.replace("admin.html");
    } catch (error) {
      console.error("Google admin sign-in failed:", error);
      status.textContent = error.message || "Google sign-in failed. Please try again.";
    }
  }

  function attachGoogleAdminAuthorization(button, clientId, status) {
    const tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: [
        "openid",
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/drive.metadata.readonly",
        "https://www.googleapis.com/auth/spreadsheets"
      ].join(" "),
      include_granted_scopes: true,
      callback: (response) => handleGoogleAdminAuthorization(response, status),
      error_callback: (error) => {
        console.error("Google admin authorization was blocked:", error);
        status.textContent = error.type === "popup_closed"
          ? "Google sign-in was closed before authorization finished."
          : "Google blocked this app. Add the selected account as a test user in Google Cloud Console → Google Auth Platform → Audience, or complete the app verification process.";
      }
    });
    button.addEventListener("click", () => {
      status.textContent = "Opening Google sign-in...";
      tokenClient.requestAccessToken({ prompt: "select_account" });
    });
  }

  window.initializeGoogleSheetsConnection = async function (button, status) {
    button.disabled = true;
    status.textContent = "Preparing Google Sheets connection...";
    try {
      const configResponse = await window.proFitnessApiFetch("/api/auth/google/config");
      const config = await configResponse.json();
      if (!configResponse.ok || !config.clientId) {
        throw new Error(config.message || "Google sign-in is not configured.");
      }

      await loadGoogleIdentityServices();
      attachGoogleAdminAuthorization(button, config.clientId, status);
      status.textContent = "";
    } catch (error) {
      console.error("Unable to initialize Google Sheets connection:", error);
      status.textContent = error.message || "Google Sheets could not be connected.";
    } finally {
      button.disabled = false;
    }
  };

  window.initializeGoogleSignIn = async function (role) {
    const status = document.getElementById("googleSignInStatus");
    const container = document.getElementById("googleSignInButton");
    if (!status || !container || !["user", "admin", "staff"].includes(role)) return;
    const staffRole = role === "staff"
      ? new URLSearchParams(window.location.search).get("role")
      : null;
    if (role === "staff" && !["trainer", "receptionist", "turf-staff"].includes(staffRole)) {
      status.textContent = "Choose a staff role before signing in with Google.";
      return;
    }

    try {
      const configResponse = await window.proFitnessApiFetch("/api/auth/google/config");
      const config = await configResponse.json();
      if (!configResponse.ok || !config.clientId) {
        throw new Error(config.message || "Google sign-in is not configured.");
      }

      await loadGoogleIdentityServices();
      window.google.accounts.id.initialize({
        client_id: config.clientId,
        callback: (response) => handleGoogleCredential(response, role, status, staffRole)
      });
      window.google.accounts.id.renderButton(container, {
        type: "standard",
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "rectangular",
        logo_alignment: "left",
        width: Math.min(300, container.clientWidth || 300)
      });
    } catch (error) {
      console.error(`Unable to initialize Google ${role} sign-in:`, error);
      status.textContent = error.message || "Google sign-in could not be initialized.";
    }
  };
})();
