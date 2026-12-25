const STAFF_ROLE_LABELS = Object.freeze({
  trainer: "Trainer",
  receptionist: "Receptionist",
  "turf-staff": "Turf Staff"
});
const staffSignInParams = new URLSearchParams(window.location.search);
const staffRole = staffSignInParams.get("role");
const emailForm = document.getElementById("staffEmailForm");
const emailInput = document.getElementById("staffEmail");
const emailCodeInput = document.getElementById("staffEmailOtp");
const requestEmailButton = document.getElementById("requestStaffEmailOtp");
const verifyEmailButton = document.getElementById("verifyStaffEmailOtp");
const emailStatus = document.getElementById("staffEmailStatus");

if (STAFF_ROLE_LABELS[staffRole]) {
  document.getElementById("staffRoleOptions").hidden = true;
  document.getElementById("staffEmailSignIn").hidden = false;
  document.getElementById("staffSigninHeading").textContent =
    `SIGN IN AS ${STAFF_ROLE_LABELS[staffRole].toUpperCase()}`;
  document.getElementById("staffSigninGuidance").textContent =
    `Use the email address allowlisted for ${STAFF_ROLE_LABELS[staffRole]}.`;
  document.getElementById("staffRoleLabel").textContent = STAFF_ROLE_LABELS[staffRole];
} else if (staffRole) {
  document.getElementById("staffSigninGuidance").textContent =
    "That staff role is not recognized. Choose one of the available roles.";
}

function getSafeNextPath() {
  const requestedNext = staffSignInParams.get("next");
  if (!requestedNext) return null;

  try {
    const target = new URL(requestedNext, window.location.origin);
    if (target.origin !== window.location.origin ||
        !["/turf.html", "/turf"].includes(target.pathname)) return null;
    const hashParams = new URLSearchParams(target.hash.slice(1));
    if ((target.searchParams.has("checkInToken") || hashParams.has("checkInToken")) &&
        staffRole !== "turf-staff") return null;
    return `${target.pathname.slice(1)}${target.search}${target.hash}`;
  } catch (error) {
    console.error("Ignoring an invalid staff sign-in return path:", error);
    return null;
  }
}

emailForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!STAFF_ROLE_LABELS[staffRole]) return;
  requestEmailButton.disabled = true;
  emailStatus.textContent = "Requesting a sign-in code...";
  try {
    const response = await window.proFitnessApiFetch("/api/auth/email/staff/request-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailInput.value.trim(), staffRole })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Unable to send a sign-in code.");
    emailCodeInput.hidden = false;
    verifyEmailButton.hidden = false;
    emailCodeInput.focus();
    emailStatus.textContent = result.message;
  } catch (error) {
    console.error("Staff email sign-in code request failed:", error);
    emailStatus.textContent = error.message || "Unable to send a sign-in code. Please try again.";
  } finally {
    requestEmailButton.disabled = false;
  }
});

async function verifyStaffEmailCode() {
  if (!STAFF_ROLE_LABELS[staffRole]) return;
  verifyEmailButton.disabled = true;
  emailStatus.textContent = "Verifying sign-in code...";
  try {
    const response = await window.proFitnessApiFetch("/api/auth/email/staff/verify-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: emailInput.value.trim(),
        code: emailCodeInput.value.trim(),
        staffRole
      })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Staff sign-in failed.");

    localStorage.setItem("staffLoggedIn", "true");
    localStorage.setItem("staffEmail", result.email);
    localStorage.setItem("staffRole", result.staffRole);
    localStorage.removeItem("staffPhone");
    clearOtherAccountState();
    const destination = getSafeNextPath() ||
      (staffRole === "turf-staff" ? "turf.html" : "staff.html");
    window.location.replace(destination);
  } catch (error) {
    console.error("Staff email sign-in verification failed:", error);
    emailStatus.textContent = error.message || "Unable to sign in. Please try again.";
  } finally {
    verifyEmailButton.disabled = false;
  }
}

function clearOtherAccountState() {
  sessionStorage.removeItem("adminGoogleAccessToken");
  ["userLoggedIn", "userEmail", "userPhone", "adminLoggedIn", "adminEmail", "adminPhone"]
    .forEach((key) => localStorage.removeItem(key));
}

verifyEmailButton.addEventListener("click", verifyStaffEmailCode);
emailCodeInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    verifyStaffEmailCode();
  }
});
