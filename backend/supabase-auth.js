function getSupabaseConfig() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY?.trim();
  if (!supabaseUrl || !supabaseAnonKey) return null;

  let parsedUrl;
  try {
    parsedUrl = new URL(supabaseUrl);
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL.");
  }
  if (parsedUrl.protocol !== "https:" &&
      !(parsedUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsedUrl.hostname))) {
    throw new Error("SUPABASE_URL must use HTTPS.");
  }

  return {
    authUrl: `${supabaseUrl.replace(/\/+$/, "")}/auth/v1`,
    apiKey: supabaseAnonKey,
    isLegacyJwtKey: /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(supabaseAnonKey)
  };
}

function getSupabaseErrorDetails(result) {
  if (!result || typeof result !== "object") return {};

  const nestedError = result.error && typeof result.error === "object"
    ? result.error
    : {};
  const rawCode = result.code || result.error_code || nestedError.code;
  const rawMessage = result.msg || result.message || result.error_description ||
    (typeof result.error === "string" ? result.error : nestedError.message);
  const code = typeof rawCode === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(rawCode)
    ? rawCode
    : undefined;
  const message = typeof rawMessage === "string"
    ? rawMessage
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted email]")
      .slice(0, 300)
      .trim()
    : undefined;

  return { code, message };
}

async function requestSupabaseAuth(path, payload) {
  const config = getSupabaseConfig();
  if (!config) {
    const error = new Error("Supabase email sign-in is not configured.");
    error.code = "SUPABASE_NOT_CONFIGURED";
    throw error;
  }

  let response;
  try {
    response = await fetch(`${config.authUrl}/${path}`, {
      method: "POST",
      headers: {
        apikey: config.apiKey,
        ...(config.isLegacyJwtKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    const error = new Error("Unable to reach Supabase Auth.");
    error.code = "SUPABASE_NETWORK_ERROR";
    throw error;
  }

  const responseText = await response.text();
  let result = {};
  try {
    result = responseText ? JSON.parse(responseText) : {};
  } catch {
    if (response.ok) {
      throw new Error("Supabase Auth returned an invalid response.");
    }
  }

  if (!response.ok) {
    const details = getSupabaseErrorDetails(result);
    console.error("SUPABASE EMAIL OTP ERROR:", {
      status: response.status,
      code: details.code,
      message: details.message || "Supabase returned no structured error message."
    });

    const error = new Error("Supabase email OTP request failed.");
    error.status = response.status;
    error.code = details.code || "SUPABASE_AUTH_ERROR";
    throw error;
  }
  return result;
}

async function sendEmailOtp(email) {
  await requestSupabaseAuth("otp", {
    email,
    create_user: false
  });
}

async function verifyEmailOtp(email, token) {
  return requestSupabaseAuth("verify", { email, token, type: "email" });
}

module.exports = { sendEmailOtp, verifyEmailOtp };
//
