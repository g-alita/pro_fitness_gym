function getWhatsAppCredentials() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION?.trim();

  if (!accessToken || !phoneNumberId || !apiVersion) {
    return null;
  }
  if (!/^v\d+\.\d+$/.test(apiVersion)) {
    throw new Error("WHATSAPP_GRAPH_API_VERSION must use the vNN.N format.");
  }
  if (!/^\d+$/.test(phoneNumberId)) {
    throw new Error("WHATSAPP_PHONE_NUMBER_ID must contain only digits.");
  }

  return { accessToken, phoneNumberId, apiVersion };
}

function getWhatsAppConfig() {
  const credentials = getWhatsAppCredentials();
  const templateName = process.env.WHATSAPP_OTP_TEMPLATE_NAME?.trim();
  const templateLanguage = process.env.WHATSAPP_OTP_TEMPLATE_LANGUAGE?.trim();
  if (!credentials || !templateName || !templateLanguage) return null;
  return { ...credentials, templateName, templateLanguage };
}

function getTurfBookingWhatsAppConfig() {
  const credentials = getWhatsAppCredentials();
  const templateName = process.env.WHATSAPP_TURF_BOOKING_TEMPLATE_NAME?.trim();
  const templateLanguage = process.env.WHATSAPP_TURF_BOOKING_TEMPLATE_LANGUAGE?.trim();
  if (!credentials || !templateName || !templateLanguage) return null;
  return { ...credentials, templateName, templateLanguage };
}

function isWhatsAppConfigured() {
  return Boolean(getWhatsAppConfig());
}

function isTurfBookingWhatsAppConfigured() {
  return Boolean(getTurfBookingWhatsAppConfig());
}

async function sendWhatsAppOtp(phone, code) {
  const config = getWhatsAppConfig();
  if (!config) {
    throw new Error("WhatsApp Cloud API is not configured.");
  }

  let response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: phone.replace(/^\+/, ""),
          type: "template",
          template: {
            name: config.templateName,
            language: { code: config.templateLanguage },
            components: [
              {
                type: "body",
                parameters: [{ type: "text", text: code }]
              },
              {
                type: "button",
                sub_type: "url",
                index: "0",
                parameters: [{ type: "text", text: code }]
              }
            ]
          }
        }),
        signal: AbortSignal.timeout(10000)
      }
    );
  } catch {
    const error = new Error("Unable to reach the WhatsApp Cloud API.");
    error.code = "WHATSAPP_NETWORK_ERROR";
    throw error;
  }

  if (!response.ok) {
    let providerCode;
    try {
      const result = await response.json();
      providerCode = result.error?.code;
    } catch {
      providerCode = undefined;
    }
    const error = new Error("WhatsApp Cloud API rejected the OTP message.");
    error.status = response.status;
    error.providerCode = providerCode;
    throw error;
  }
  await response.arrayBuffer();
}

async function sendTurfBookingConfirmation(phone, booking, qrImage) {
  const config = getTurfBookingWhatsAppConfig();
  if (!config) {
    throw new Error("Turf booking WhatsApp template is not configured.");
  }

  const mediaForm = new FormData();
  mediaForm.append("messaging_product", "whatsapp");
  mediaForm.append("type", "image/png");
  mediaForm.append("file", new Blob([qrImage], { type: "image/png" }), "turf-entry-pass.png");

  let uploadResponse;
  try {
    uploadResponse = await fetch(
      `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/media`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}` },
        body: mediaForm,
        signal: AbortSignal.timeout(15000)
      }
    );
  } catch {
    const error = new Error("Unable to upload the turf pass to WhatsApp.");
    error.code = "WHATSAPP_MEDIA_NETWORK_ERROR";
    throw error;
  }

  const uploadResult = await uploadResponse.json().catch(() => ({}));
  if (!uploadResponse.ok || typeof uploadResult.id !== "string") {
    const error = new Error("WhatsApp rejected the turf pass image upload.");
    error.status = uploadResponse.status;
    error.providerCode = uploadResult.error?.code;
    throw error;
  }

  let messageResponse;
  try {
    messageResponse = await fetch(
      `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: phone.replace(/^\+/, ""),
          type: "template",
          template: {
            name: config.templateName,
            language: { code: config.templateLanguage },
            components: [
              {
                type: "header",
                parameters: [{ type: "image", image: { id: uploadResult.id } }]
              },
              {
                type: "body",
                parameters: [
                  { type: "text", text: booking.name },
                  { type: "text", text: booking.bookingId },
                  { type: "text", text: booking.totalAmount }
                ]
              }
            ]
          }
        }),
        signal: AbortSignal.timeout(15000)
      }
    );
  } catch {
    const error = new Error("Unable to send the turf pass with WhatsApp.");
    error.code = "WHATSAPP_MESSAGE_NETWORK_ERROR";
    throw error;
  }

  const messageResult = await messageResponse.json().catch(() => ({}));
  if (!messageResponse.ok) {
    const error = new Error("WhatsApp rejected the turf booking message.");
    error.status = messageResponse.status;
    error.providerCode = messageResult.error?.code;
    throw error;
  }
  return messageResult;
}

module.exports = {
  isWhatsAppConfigured,
  isTurfBookingWhatsAppConfigured,
  sendWhatsAppOtp,
  sendTurfBookingConfirmation
};
