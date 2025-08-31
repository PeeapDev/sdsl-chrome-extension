// Configure your hosted Superadmin here
window.SDSL_CFG = {
  // Google OAuth Web Client ID (from Google Cloud Console)
  GOOGLE_CLIENT_ID: "235286124653-eljkh7p07i8i1cbfjegjlp44lkm4n9d8.apps.googleusercontent.com",
  // Apps Script Web App URL base (no trailing path). Example: https://script.google.com/macros/s/AKfycb.../exec
  GAS_BASE: "https://script.google.com/macros/s/AKfycbxPXykhMcEGH-uXVATYiy7QJ0XyP-grNFbBMh6B605dZh2lDnlVgk9Uj3RR3r0rsTFMvA/exec",
  // After login where to redirect by default (user dashboard)
  POST_LOGIN_REDIRECT: "/ai/dashboard.html",
  // Login page path (used by guards)
  LOGIN_PATH: "http://localhost:8000/ai/login.html",
  // Dev only: when true, skip Google auth checks and allow pages to load without login
  DEV_SKIP_AUTH: false
};
