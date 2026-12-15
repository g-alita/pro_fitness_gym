window.PRO_FITNESS_API_BASE_URL = "https://wnxkfld9lc.execute-api.ap-south-1.amazonaws.com";

window.PRO_FITNESS_API_ROUTES = Object.freeze({
  contact: "/api/contact",
  faqSearch: "/api/faq/search",
  login: "/api/login",
  register: "/api/register",
  memberships: "/api/memberships",
  turfSlots: "/api/turf/slots",
  turfConfirm: "/api/turf-bookings/confirm",
  turfPass: "/api/turf-bookings/pass",
  auth: Object.freeze({
    logout: "/api/auth/logout",
    email: Object.freeze({
      userRequestCode: "/api/auth/email/user/request-code",
      userVerifyCode: "/api/auth/email/user/verify-code",
      adminRequestCode: "/api/auth/email/admin/request-code",
      adminVerifyCode: "/api/auth/email/admin/verify-code",
      staffRequestCode: "/api/auth/email/staff/request-code",
      staffVerifyCode: "/api/auth/email/staff/verify-code"
    }),
    phoneRequestCode: (role) => `/api/auth/phone/${encodeURIComponent(role)}/request-code`,
    phoneVerifyCode: (role) => `/api/auth/phone/${encodeURIComponent(role)}/verify-code`,
    googleConfig: "/api/auth/google/config",
    googleLogin: (role) => `/api/auth/google/${encodeURIComponent(role)}`
  }),
  staffSession: "/api/staff/session",
  staffTurfCheckIn: "/api/staff/turf-bookings/check-in",
  adminSession: "/api/admin/session",
  adminStaff: "/api/admin/staff",
  adminDatasets: "/api/admin/datasets",
  users: "/api/users"
});

window.proFitnessApiUrl = function (path) {
  const baseUrl = (window.PRO_FITNESS_API_BASE_URL || "").replace(/\/+$/, "");
  const configuredRoute = window.PRO_FITNESS_API_ROUTES[path];
  const apiPath = typeof configuredRoute === "string" ? configuredRoute : path;
  return `${baseUrl}/${apiPath.replace(/^\/+/, "")}`;
};

window.proFitnessApiFetch = function (url, options = {}) {
  const requestUrl = /^https?:\/\//i.test(url) ? url : window.proFitnessApiUrl(url);
  return fetch(requestUrl, { credentials: "include", ...options });
};
